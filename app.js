/* 稳不稳 · app.js — 界面、交互与可视化（零依赖；所有计算在浏览器本地完成） */
(function () {
  'use strict';
  var Stats = window.WenStats;
  var Demo = window.WenDemo;
  if (!Stats) { document.body.insertAdjacentHTML('beforeend', '<p style="padding:24px">统计内核 stats.js 未载入。</p>'); return; }

  var $ = function (id) { return document.getElementById(id); };
  var ESC_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return ESC_MAP[c]; }); }
  function pct(x) { return (x * 100).toFixed(1) + '%'; }
  function pp(x) { return (x * 100).toFixed(1); }
  function fmtSigned(x, d) { d = d == null ? 2 : d; return (x >= 0 ? '+' : '−') + Math.abs(x).toFixed(d); }
  function fmtNum(x, d) { if (x == null || !isFinite(x)) return '—'; d = d == null ? 2 : d; return Number(x).toFixed(d); }
  function fmtP(p) {
    if (p == null || !isFinite(p)) return '—';
    if (p < 0.0001) return '< 0.0001';
    if (p < 0.01) return p.toFixed(4);
    return p.toFixed(3);
  }
  function truncate(s, n) { s = String(s); return s.length > n ? s.slice(0, n - 1) + '…' : s; }
  function prefersReduced() { return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches; }
  function scrollToEl(el) { if (el) el.scrollIntoView({ behavior: prefersReduced() ? 'auto' : 'smooth', block: 'start' }); }
  function safeScroll(sel) { var el = $(sel); if (el) scrollToEl(el); }

  var state = {
    parsed: null, meta: [], source: 'none', fileName: '', isDemo: false,
    config: null, result: null, selectedIndex: 0, hoverIndex: null,
    lastRunOk: false, revealed: false, runSeq: 0
  };
  var chartGeom = null;
  var runTimer = null;
  var toastTimer = null;
  var SKIP_LABELS = {
    'small-n': '有效样本不足 10', 'small-group': '某一组不足 2 人', 'no-df': '残差自由度不足 2',
    'collinear': '共线 / 近似共线', 'nonfinite': '结果非有限'
  };

  /* ============================== 数据载入 ============================== */
  function decodeBuffer(buffer) {
    var bytes = new Uint8Array(buffer);
    if (bytes.length >= 3 && bytes[0] === 0xEF && bytes[1] === 0xBB && bytes[2] === 0xBF) {
      return new TextDecoder('utf-8').decode(bytes.subarray(3));
    }
    if (bytes.length >= 2 && bytes[0] === 0xFF && bytes[1] === 0xFE) return new TextDecoder('utf-16le').decode(bytes.subarray(2));
    if (bytes.length >= 2 && bytes[0] === 0xFE && bytes[1] === 0xFF) return new TextDecoder('utf-16be').decode(bytes.subarray(2));
    try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
    catch (e) {
      try { return new TextDecoder('gb18030').decode(bytes); }
      catch (e2) { return new TextDecoder('utf-8').decode(bytes); }
    }
  }

  function colValues(name) {
    var idx = state.parsed.columns.indexOf(name);
    if (idx < 0) return [];
    return state.parsed.rows.map(function (r) { return r[idx]; });
  }
  function groupCandidates(outcome) {
    return state.meta.filter(function (m) {
      if (m.name === outcome || m.kind === 'empty') return false;
      return Stats.binaryLevels(colValues(m.name)).length === 2;
    }).map(function (m) { return m.name; });
  }
  function covCandidates(outcome, group) {
    return state.meta.filter(function (m) { return m.kind === 'numeric' && m.name !== outcome && m.name !== group; }).map(function (m) { return m.name; });
  }

  function applyDataset(parsed, opts) {
    opts = opts || {};
    if (!parsed || !parsed.columns.length || !parsed.rows.length) throw new Error('CSV 里没有可读取的列或数据行。');
    state.parsed = parsed;
    state.meta = Stats.analyzeColumns(parsed);
    state.source = opts.isDemo ? 'demo' : 'upload';
    state.isDemo = !!opts.isDemo;
    state.fileName = opts.fileName || (opts.isDemo ? 'demo.csv' : 'uploaded.csv');
    state.config = Stats.suggestConfig(parsed);
    state.result = null;
    state.selectedIndex = 0; state.hoverIndex = null;
    state.lastRunOk = false;

    renderPreview(parsed);
    renderControls();
    updateDynamicNotes();
    runNow({ fromLoad: true });
  }

  function renderPreview(parsed) {
    var cols = parsed.columns, rows = parsed.rows;
    $('previewCount').textContent = cols.length + ' 列 × ' + rows.length + ' 行';
    $('dataTag').textContent = state.isDemo ? '模拟数据 · 仅演示' : '本地上传 · 不离开浏览器';
    $('dataTag').className = 'tag ' + (state.isDemo ? 'tag-demo' : 'tag-local');
    var numCols = state.meta.filter(function (m) { return m.kind === 'numeric'; }).length;
    var cats = state.meta.filter(function (m) { return m.kind === 'categorical' || m.kind === 'empty'; }).length;
    var binCount = state.meta.filter(function (m) { return Stats.binaryLevels(colValues(m.name)).length === 2; }).length;
    var bits = [rows.length + ' 行 × ' + cols.length + ' 列', numCols + ' 个数值列', cats + ' 个分类列'];
    if (binCount) bits.push(binCount + ' 个二分类候选');
    if (state.isDemo) bits.push('120 名模拟学生 · 仅演示');
    $('dataSummary').textContent = bits.join(' · ');

    var maxCols = 12;
    var shownCols = cols.slice(0, maxCols);
    var previewRows = rows.slice(0, 4);
    var html = '<thead><tr>' + shownCols.map(function (c) { return '<th scope="col">' + esc(c) + '</th>'; }).join('') + '</tr></thead><tbody>';
    previewRows.forEach(function (r) {
      html += '<tr>' + shownCols.map(function (_, i) {
        var v = r[i];
        if (Stats.isMissing(v)) return '<td class="is-missing" aria-label="缺失">·</td>';
        return '<td title="' + esc(String(v)) + '">' + esc(String(v)) + '</td>';
      }).join('') + '</tr>';
    });
    html += '</tbody>';
    $('previewTable').innerHTML = html;
    var notes = [];
    notes.push('仅展示前 ' + Math.min(4, rows.length) + ' 行' + (cols.length > maxCols ? '、前 ' + maxCols + ' 列' : '') + '，全部 ' + rows.length + ' 行参与计算。');
    if (parsed.warnings && parsed.warnings.length) notes.push('读取提示：' + parsed.warnings.join('；') + '。');
    $('previewNote').textContent = notes.join(' ');
    if (state.isDemo) {
      $('dataNotice').textContent = '已载入模拟数据（120 名模拟学生，仅演示）。数据完全虚构，不是真实研究发现。';
      $('dataNotice').className = 'notice notice-ok';
    } else {
      $('dataNotice').textContent = '已读取「' + state.fileName + '」：' + rows.length + ' 行 × ' + cols.length + ' 列。数据只在浏览器内存里，没有上传。';
      $('dataNotice').className = 'notice notice-ok';
    }
  }

  /* ============================== 控件 ============================== */
  function renderControls() {
    var cfg = state.config, parsed = state.parsed, meta = state.meta;
    var numericNames = meta.filter(function (m) { return m.kind === 'numeric'; }).map(function (m) { return m.name; });
    var outcomeSel = $('outcomeSelect');
    if (numericNames.length) {
      outcomeSel.innerHTML = numericNames.map(function (n) { return '<option value="' + esc(n) + '">' + esc(n) + '</option>'; }).join('');
      outcomeSel.disabled = false;
      if (numericNames.indexOf(cfg.outcome) < 0) cfg.outcome = numericNames[0];
      outcomeSel.value = cfg.outcome;
    } else {
      outcomeSel.innerHTML = '<option value="">没有数值列</option>'; outcomeSel.disabled = true; cfg.outcome = null;
    }

    var gCands = groupCandidates(cfg.outcome);
    var groupSel = $('groupSelect');
    if (gCands.length) {
      groupSel.innerHTML = gCands.map(function (n) {
        var lv = Stats.binaryLevels(colValues(n));
        return '<option value="' + esc(n) + '">' + esc(n) + '（' + esc(lv[0]) + ' / ' + esc(lv[1]) + '）</option>';
      }).join('');
      groupSel.disabled = false;
      if (gCands.indexOf(cfg.group) < 0) cfg.group = gCands[0];
      groupSel.value = cfg.group;
    } else {
      groupSel.innerHTML = '<option value="">没有二分类列</option>'; groupSel.disabled = true; cfg.group = null;
    }

    var dirSel = $('directionSelect');
    if (cfg.group && gCands.indexOf(cfg.group) >= 0) {
      var lv = Stats.binaryLevels(colValues(cfg.group));
      if (lv.indexOf(cfg.groupA) < 0) cfg.groupA = lv[0];
      cfg.groupB = lv[0] === cfg.groupA ? lv[1] : lv[0];
      dirSel.innerHTML = '<option value="' + esc(lv[0]) + '">' + esc(lv[0]) + ' − ' + esc(lv[1]) + '（A = ' + esc(lv[0]) + '）</option>' +
        '<option value="' + esc(lv[1]) + '">' + esc(lv[1]) + ' − ' + esc(lv[0]) + '（A = ' + esc(lv[1]) + '）</option>';
      dirSel.value = cfg.groupA; dirSel.disabled = false;
    } else {
      cfg.groupA = null; cfg.groupB = null;
      dirSel.innerHTML = '<option value="">先选分组</option>'; dirSel.disabled = true;
    }

    var cCands = covCandidates(cfg.outcome, cfg.group);
    cfg.covariates = (cfg.covariates || []).filter(function (c, i, a) { return cCands.indexOf(c) >= 0 && a.indexOf(c) === i; });
    if (cfg.covariates.length > Stats.MAX_COVARIATES) cfg.covariates = cfg.covariates.slice(0, Stats.MAX_COVARIATES);
    if (!cfg.covariates.length && cCands.length) cfg.covariates = cCands.slice(0, Stats.MAX_COVARIATES);
    if (!cfg.outliers || !cfg.outliers.length) cfg.outliers = ['all', 'trim3'];
    $('outlierTrim').checked = cfg.outliers.indexOf('trim3') >= 0;

    var chips = $('covChips');
    if (!cCands.length) {
      chips.innerHTML = '<p class="cov-empty">没有可用的数值协变量——将只比较两组的均值差（空协变量集）。</p>';
    } else {
      chips.innerHTML = cCands.map(function (n) {
        var m = meta.filter(function (x) { return x.name === n; })[0];
        var checked = cfg.covariates.indexOf(n) >= 0;
        return '<label class="cov-chip" title="' + esc(n) + '（缺失 ' + m.missing + ' 行）">' +
          '<input type="checkbox" data-cov="' + esc(n) + '"' + (checked ? ' checked' : '') + '>' +
          '<span class="chip-box" aria-hidden="true"></span><span class="chip-name">' + esc(n) + '</span>' +
          '<span class="chip-meta">' + (m.missing ? '缺失 ' + m.missing : '完整') + '</span></label>';
      }).join('');
    }
    updateChipAvailability();
    updateDynamicNotes();
  }

  function readControls() {
    var cfg = state.config || {};
    cfg.outcome = $('outcomeSelect').value || null;
    cfg.group = $('groupSelect').value || null;
    cfg.groupA = $('directionSelect').value || null;
    if (cfg.group) {
      var lv = Stats.binaryLevels(colValues(cfg.group));
      cfg.groupB = lv.length === 2 ? lv[lv[0] === cfg.groupA ? 1 : 0] : null;
    } else { cfg.groupA = null; cfg.groupB = null; }
    var covs = [];
    Array.prototype.forEach.call($('covChips').querySelectorAll('input[data-cov]'), function (inp) { if (inp.checked) covs.push(inp.getAttribute('data-cov')); });
    cfg.covariates = covs;
    cfg.outliers = ['all'];
    if ($('outlierTrim').checked) cfg.outliers.push('trim3');
    state.config = cfg;
    return cfg;
  }

  function updateChipAvailability() {
    var inputs = Array.prototype.slice.call($('covChips').querySelectorAll('input[data-cov]'));
    var checked = inputs.filter(function (i) { return i.checked; });
    var max = Stats.MAX_COVARIATES;
    inputs.forEach(function (inp) {
      var dis = !inp.checked && checked.length >= max;
      inp.disabled = dis;
      var label = inp.closest('.cov-chip');
      if (label) label.classList.toggle('is-disabled', dis);
    });
    $('covCount').textContent = checked.length + ' / ' + max;
    var cCands = covCandidates(state.config.outcome, state.config.group);
    var note = '';
    if (!cCands.length) note = '没有可纳入的数值协变量。';
    else if (cCands.length > max) note = '检测到 ' + cCands.length + ' 个数值协变量，最多同时纳入 ' + max + ' 个（已先勾选前 ' + Math.min(max, cCands.length) + ' 个）。取消一个后可以改选其他。';
    else if (checked.length >= max) note = '已选满 ' + max + ' 个。要换其他变量，先取消一个。';
    else note = '未勾选的变量不会进入任何模型；因此它们也不在「控制 / 不控制」的对比里。';
    $('covNote').textContent = note;
  }

  function updateDynamicNotes() {
    var cfg = state.config || {};
    var k = (cfg.covariates || []).length;
    var m = (cfg.outliers || ['all']).length;
    var total = Math.pow(2, k) * m;
    $('planText').innerHTML = '2<sup>' + k + '</sup> × ' + m + ' = ' + total + ' 个模型';
    $('planNote').textContent = '覆盖 ' + Math.pow(2, k) + ' 个协变量子集（含空集）× ' + m + ' 种异常值政策；每个模型都做 OLS + 双侧 t 检验。';

    if (cfg.groupA && cfg.groupB) {
      $('directionNote').textContent = '正效应 =「' + cfg.groupA + '」的结局高于「' + cfg.groupB + '」；效应保持原结局单位。';
    } else {
      $('directionNote').textContent = '正效应 = A 组结局更高；负值反之。';
    }

    var note = '';
    if (cfg.outcome && state.meta.some(function (x) { return x.name === cfg.outcome && x.kind === 'numeric'; })) {
      var vals = colValues(cfg.outcome);
      var info = Stats.computeOutlierFlags(vals, Stats.Z_THRESHOLD);
      if (isFinite(info.mean) && isFinite(info.sd)) {
        note = '按原始结局（n = ' + info.n + '）：均值 ' + info.mean.toFixed(1) + '，样本 SD ' + info.sd.toFixed(2) + '；|z| > 3 的有 ' + info.removed + ' 行。';
        if (cfg.outliers.indexOf('trim3') >= 0) note += '剔除后剩 ' + (info.n - info.removed) + ' 行，再按每个模型所选变量做逐列删除。';
        else note += '当前只纳入「保留全部观测」——剔除异常值的方案不会出现。';
      }
    }
    if (cfg.outliers && cfg.outliers.length === 1 && cfg.outliers[0] === 'all') note += '（只纳入一种异常值政策时，异常值不再是一个可比较的选择。）';
    $('outlierNote').textContent = note;
    $('outlierAll').checked = true;
  }

  /* ============================== 运行体检 ============================== */
  function setConfigError(msg) {
    var box = $('configError');
    if (msg) { box.textContent = msg; box.hidden = false; } else { box.hidden = true; box.textContent = ''; }
  }

  function scheduleRun(delay) {
    clearTimeout(runTimer);
    $('runStatus').textContent = '正在重算…';
    $('runStatus').className = 'run-status is-busy';
    runTimer = setTimeout(function () { runNow({ auto: true }); }, delay == null ? 90 : delay);
  }

  function runNow(opts) {
    opts = opts || {};
    if (!state.parsed) return;
    readControls();
    var cfg = state.config;
    var errs = [];
    if (!cfg.outcome) errs.push('没有可用的数字结局：需要一列非缺失数值 ≥ 2 的数值列。');
    if (!cfg.group) errs.push('没有找到恰好含 2 个非空组别的分组列，请上传带二分类分组列的 CSV。');
    if (cfg.outcome && cfg.group && cfg.outcome === cfg.group) errs.push('结局与分组不能是同一列。');
    if (cfg.outliers.length === 0) errs.push('至少保留一种异常值处理方式。');
    if (errs.length) {
      setConfigError(errs.join(' '));
      $('results').hidden = true; $('emptyState').hidden = true;
      $('runStatus').textContent = '设定待完善';
      $('runStatus').className = 'run-status is-bad';
      return;
    }
    var seq = ++state.runSeq;
    var res;
    try { res = Stats.runMultiverse(state.parsed, cfg); }
    catch (err) {
      setConfigError('体检没有跑成：' + (err && err.message ? err.message : '未知错误'));
      $('results').hidden = true;
      $('runStatus').textContent = '设定待完善';
      $('runStatus').className = 'run-status is-bad';
      return;
    }
    if (seq !== state.runSeq) return;
    state.result = res;
    state.selectedIndex = 0; state.hoverIndex = null;
    state.lastRunOk = res.validCount > 0;
    setConfigError('');

    $('runStatus').textContent = '✓ 已跑完 ' + res.validCount + ' 个有效模型' + (res.skippedCount ? ' · 跳过 ' + res.skippedCount + ' 个' : ' · 0 个跳过');
    $('runStatus').className = 'run-status is-ok';

    if (!res.validCount) {
      $('results').hidden = true;
      $('emptyTitle').textContent = '所有候选模型都无效';
      var reasons = Object.keys(res.skippedByReason).map(function (k) { return (SKIP_LABELS[k] || k) + ' ' + res.skippedByReason[k] + ' 个'; }).join('；');
      $('emptyText').textContent = '共枚举 ' + res.totalEnumerated + ' 个模型，但没有一个满足有效性条件（n≥10、每组≥2、df≥2、满秩）。原因：' + (reasons || '—') + '。可以少选几个协变量，或换一份样本量更大的数据。';
      $('emptyState').hidden = false;
      return;
    }
    $('emptyState').hidden = true;
    $('results').hidden = false;

    renderVerdict(res);
    renderChart(res);
    renderFatal(res);
    renderLedger(res);

    if (!state.revealed) {
      state.revealed = true;
      $('results').classList.add('is-revealed');
    }
  }

  /* ============================== 03 结论 ============================== */

  /* ============================== 03b 把结论带走 ============================== */
  function reportTexts() {
    var res = state.result; if (!res) return null;
    var v = res.verdict;
    var dataLabel = state.isDemo ? '本页模拟数据（120 名虚构学生，仅演示）' : '本地上传数据（' + (state.fileName || 'CSV') + '）';
    var result = '基于' + dataLabel + '，换合理做法后结论为「' + v.label + '」：' + v.sentence;
    if (res.dimensions.length && res.dimensions[0].gap > 0) {
      var d = res.dimensions[0], lb = dimLabels(d);
      result += ' 其中影响最大的是：' + d.title + ' —— ' + lb.withText + '时显著率 ' + pct(d.withRate) + '（' + d.withSig + '/' + d.withN + '），' + lb.withoutText + '时 ' + pct(d.withoutRate) + '（' + d.withoutSig + '/' + d.withoutN + '），相差 ' + pp(d.gap) + ' 个百分点。';
    } else if (res.dimensions.length) {
      result += ' 当前可比较的合理选择之间，显著率没有明显差别。';
    } else {
      result += ' 当前没有可比较的二元选择；这个结论只覆盖单一设定。';
    }
    var covText = res.covariates.length ? '「' + res.covariates.join('、') + '」的全部子集（含空集）' : '无协变量这一种设定';
    var polText = res.outlierPolicies.map(function (p) { return p === 'all' ? '保留全部观测' : '剔除 |z|>3 的异常值'; }).join(' / ');
    var method = '方法：以「' + res.outcome + '」为结局，以「' + res.group + '」为分组（比较 ' + res.groupA + ' − ' + res.groupB + '），对' + covText + '分别拟合 OLS 线性可加模型，并采用异常值政策：' + polText + '。共穷举 ' + res.totalEnumerated + ' 个模型，其中 ' + res.validCount + ' 个有效、' + res.skippedCount + ' 个跳过（n<10、每组<2、df<2 或不满秩）。逐模型记录组别系数的双侧 t 检验 p 值，以 α = ' + res.alpha + ' 判断显著。';
    var limits = '边界：这是对所选线性可加模型与选择集的稳健性体检，不是预先注册的分析计划，也不是因果推断或对错判决；p < .05 只是一个约定，未做多重比较校正，逐模型成列删除也可能引入偏差。';
    limits += state.isDemo ? ' 本页用的是 120 名虚构学生的模拟数据，只用于演示方法，不能当作现实发现。' : ' 数据只在你的浏览器内存里计算，没有上传；请结合研究设计解读。';
    var title = '稳不稳 · 数据结论稳健性体检：' + v.label;
    return { title: title, result: result, method: method, limits: limits, all: [title, '', '【结果】' + result, '', '【方法】' + method, '', '【边界】' + limits].join('\n') };
  }

  function renderReportKit(res) {
    var t = reportTexts(); if (!t) return;
    var elResult = $('rkResult'), elMethod = $('rkMethod'), elLimits = $('rkLimits');
    if (elResult) elResult.textContent = t.result;
    if (elMethod) elMethod.textContent = t.method;
    if (elLimits) elLimits.textContent = t.limits;
    var st = $('rkStatus'); if (st) st.textContent = '';
    var ps = $('printSheet');
    if (!ps) return;
    var v = res.verdict, d = res.dimensions && res.dimensions[0];
    var topText = d && d.gap > 0 ? esc(d.title) + '：相差 ' + pp(d.gap) + ' 个百分点' : '没有明显的最致命选择';
    var source = state.isDemo ? '模拟数据 · 仅演示（120 名虚构学生）' : '本地上传 · ' + esc(state.fileName || 'CSV') + '（未上传）';
    ps.innerHTML = '<div class="ps-top">' +
      '<div><div class="ps-brand"><span class="ps-seal">稳</span>稳不稳 · 数据结论稳健性体检单</div><div class="ps-label">VERDICT / 结论</div><h1>' + esc(v.label) + '：' + esc(v.headline) + '</h1><p class="ps-sentence">' + esc(res.directionNote) + '</p></div>' +
      '<div class="ps-meta">' + esc(source) + '<br>生成于 ' + esc(new Date().toLocaleString('zh-CN', { hour12: false })) + '<br>只读体检 · 不是判决书</div></div>' +
      '<div class="ps-stats"><div class="ps-stat"><b>' + v.sigCount + ' / ' + v.nSpecs + '</b><span>合理分析中显著（α = ' + res.alpha + '） · ' + pct(v.sigRate) + '</span></div>' +
      '<div class="ps-stat"><b>' + esc(topText) + '</b><span>最要命的选择</span></div>' +
      '<div class="ps-stat"><b>' + res.validCount + ' / ' + res.skippedCount + '</b><span>有效模型 / 跳过模型</span></div></div>' +
      '<h2>把结果写清楚（自动生成，可改）</h2>' +
      '<div class="ps-sec"><b>01 · 结果句</b><p>' + esc(t.result) + '</p></div>' +
      '<div class="ps-sec"><b>02 · 方法句</b><p>' + esc(t.method) + '</p></div>' +
      '<div class="ps-sec"><b>03 · 边界句</b><p>' + esc(t.limits) + '</p></div>' +
      '<div class="ps-foot">完整逐模型结果见同页「下载 JSON 摘要」。稳不稳 v' + esc(Stats.VERSION) + ' · 本地计算 · 没有上传数据。<br>PASS / FAIL 不是判决；请按你的研究设计、预注册和领域规范继续判断。</div>';
  }

  function renderVerdict(res) {
    var v = res.verdict;
    var panel = $('verdictPanel');
    panel.className = 'verdict-panel level-' + v.level;
    $('verdictStamp').textContent = v.label;
    $('verdictHeadline').textContent = v.headline;
    $('verdictSentence').textContent = v.sentence;
    $('verdictDirection').textContent = res.directionNote;
    $('verdictRules').textContent = v.rules + ' 这里只对“你选定的这些合理做法”负责；它们不是全部可能的研究设计。';
    $('statSig').textContent = v.sigCount;
    $('statN').textContent = v.nSpecs;
    $('statRate').textContent = pct(v.sigRate);
    $('statSame').textContent = v.sameDirectionSignificant;
    $('statOpposite').textContent = v.oppositeSignificant;
    $('statSampleN').textContent = res.sampleN.min === res.sampleN.max ? String(res.sampleN.min) : res.sampleN.min + '–' + res.sampleN.max;
    $('statValidSkip').textContent = res.validCount + ' / ' + res.skippedCount;

    var tag = $('verdictDataTag');
    if (state.isDemo) { tag.textContent = '模拟数据 · 仅演示'; tag.className = 'verdict-data-tag is-demo'; }
    else { tag.textContent = '本地上传 · ' + state.fileName; tag.className = 'verdict-data-tag'; }

    var teaser = $('verdictTeaser');
    if (res.dimensions.length && res.dimensions[0].gap > 0) {
      var top = res.dimensions[0];
      teaser.textContent = '最要命的选择：' + top.title + ' → 显著率相差 ' + pp(top.gap) + ' 个百分点 ↓';
      teaser.href = '#fatal';
    } else if (res.dimensions.length) {
      teaser.textContent = '各选择之间的显著率没有差别；可继续看 04 全景 ↓';
      teaser.href = '#overview';
    } else {
      teaser.textContent = '当前没有可比较的二元选择（至少勾选 1 个协变量或同时纳入两种异常值政策）';
      teaser.href = '#overview';
    }
    renderReportKit(res);
  }

  /* ============================== 04 规格曲线 + 选择矩阵 ============================== */
  var CW = 1180, CL = 132, CR = 14, CTOP = 46, CH = 280, CURVE_BOTTOM = CTOP + CH, MATRIX_HEADER = 384, ROW_H = 24;
  function niceTicks(lo, hi, target) {
    target = target || 5;
    var span = hi - lo; if (!(span > 0)) span = 1;
    var raw = span / target;
    var mag = Math.pow(10, Math.floor(Math.log10(raw)));
    var norm = raw / mag;
    var step = (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10) * mag;
    var start = Math.ceil(lo / step - 1e-10) * step;
    var ticks = [];
    for (var i = 0; i < 60; i++) {
      var val = start + i * step;
      if (val > hi + step * 1e-9) break;
      ticks.push(Math.abs(val) < 1e-12 ? 0 : +val.toFixed(10));
    }
    return { ticks: ticks, step: step };
  }
  function buildChartSVG(res) {
    var specs = res.specs, N = specs.length;
    var plotW = CW - CL - CR;
    var step = plotW / N;
    var loD = Math.min.apply(null, specs.map(function (s) { return s.ciLow; }).concat([0]));
    var hiD = Math.max.apply(null, specs.map(function (s) { return s.ciHigh; }).concat([0]));
    var rawSpan = hiD - loD || 1;
    var lo = loD - rawSpan * 0.07, hi = hiD + rawSpan * 0.07;
    var nt = niceTicks(lo, hi, 5);
    if (!nt.ticks.length) nt = { ticks: [lo, hi] };
    var y = function (v) { return CTOP + CH - (v - lo) / (hi - lo) * CH; };
    var xs = specs.map(function (_, i) { return CL + (i + 0.5) * step; });
    var ys = specs.map(function (s) { return y(s.effect); });
    var r = Math.max(2.6, Math.min(4.1, step * 0.42));
    var rows = res.covariates.map(function (name) {
      return { label: truncate(name, 10), full: name, isOn: function (s) { return s.covariates.indexOf(name) >= 0; } };
    });
    if (res.hasOutlier) rows.push({ label: '剔除异常值', full: '剔除 |z| > 3 的异常值', isOn: function (s) { return s.outlier === 'trim3'; } });
    var firstRowY = MATRIX_HEADER + 20;
    var H = rows.length ? firstRowY + (rows.length - 1) * ROW_H + 26 : CURVE_BOTTOM + 70;
    var lastRowY = rows.length ? firstRowY + (rows.length - 1) * ROW_H : CURVE_BOTTOM;
    var bandBottom = lastRowY + 13;

    var svg = [];
    svg.push('<svg id="specSvg" class="spec-svg" viewBox="0 0 ' + CW + ' ' + H + '" role="img" aria-label="规格曲线与选择矩阵：' + N + ' 个模型按效应从大到小排列">');
    svg.push('<text x="' + CL + '" y="22" class="svg-title">组间效应（' + esc(res.groupA) + ' − ' + esc(res.groupB) + '，原单位）</text>');
    svg.push('<text x="' + (CW - CR) + '" y="22" class="svg-note" text-anchor="end">每一列 = 1 个模型 · 悬停 / 点击查看</text>');

    // grid + y ticks
    nt.ticks.forEach(function (t) {
      var ty = y(t);
      if (ty < CTOP - 2 || ty > CURVE_BOTTOM + 2) return;
      svg.push('<line x1="' + CL + '" x2="' + (CW - CR) + '" y1="' + ty.toFixed(2) + '" y2="' + ty.toFixed(2) + '" class="' + (t === 0 ? 'zero-line' : 'grid-line') + '"/>');
      svg.push('<text x="' + (CL - 10) + '" y="' + (ty + 4).toFixed(2) + '" text-anchor="end" class="tick">' + t + '</text>');
    });
    // zero tag
    svg.push('<text x="' + (CL + 6) + '" y="' + (y(0) - 6).toFixed(2) + '" class="zero-tag">0 · 无差异</text>');

    // bands
    svg.push('<rect id="selBand" class="col-band sel" x="0" y="' + (CTOP - 14) + '" width="0" height="' + (bandBottom - CTOP + 14) + '" display="none"/>');
    svg.push('<rect id="hoverBand" class="col-band hov" x="0" y="' + (CTOP - 14) + '" width="0" height="' + (bandBottom - CTOP + 14) + '" display="none"/>');

    // y axis title for matrix + x ticks
    var tickIdxs = N === 1 ? [0] : [0, Math.round((N - 1) / 4), Math.round((N - 1) / 2), Math.round((N - 1) * 3 / 4), N - 1];
    tickIdxs = tickIdxs.filter(function (v, i, a) { return a.indexOf(v) === i; });
    tickIdxs.forEach(function (idx) {
      svg.push('<line x1="' + xs[idx].toFixed(2) + '" x2="' + xs[idx].toFixed(2) + '" y1="' + (CURVE_BOTTOM + 4) + '" y2="' + (CURVE_BOTTOM + 9) + '" class="x-tick-line"/>');
      svg.push('<text x="' + xs[idx].toFixed(2) + '" y="' + (CURVE_BOTTOM + 24) + '" text-anchor="middle" class="tick">' + (idx + 1) + '</text>');
    });
    svg.push('<text x="' + CL + '" y="' + (CURVE_BOTTOM + 45) + '" class="axis-caption">方案序号（按效应从大到小）</text>');

    if (rows.length) {
      svg.push('<line x1="16" x2="' + (CW - CR) + '" y1="' + (MATRIX_HEADER - 8) + '" y2="' + (MATRIX_HEADER - 8) + '" class="mx-rule"/>');
      svg.push('<text x="16" y="' + (MATRIX_HEADER + 9) + '" class="mx-heading">选择矩阵</text>');
      svg.push('<text x="' + (CW - CR) + '" y="' + (MATRIX_HEADER + 9) + '" text-anchor="end" class="mx-legend">● 纳入　○ 未纳入</text>');
      rows.forEach(function (row, ri) {
        var cy = firstRowY + ri * ROW_H;
        svg.push('<text x="' + (CL - 12) + '" y="' + (cy + 4) + '" text-anchor="end" class="row-label">' + esc(row.label) + (row.label !== row.full ? '<title>' + esc(row.full) + '</title>' : '') + '</text>');
        if (ri < rows.length - 1) svg.push('<line x1="' + CL + '" x2="' + (CW - CR) + '" y1="' + (cy + ROW_H / 2) + '" y2="' + (cy + ROW_H / 2) + '" class="mx-row-line"/>');
        specs.forEach(function (s, i) {
          var on = row.isOn(s);
          svg.push('<circle class="mx ' + (on ? 'on' : 'off') + '" cx="' + xs[i].toFixed(2) + '" cy="' + cy + '" r="' + (on ? 3.1 : 1.5) + '"/>');
        });
      });
    }

    // CI whiskers + dots (curve)
    specs.forEach(function (s, i) {
      var cls = s.sig ? (s.effect > 0 ? 'pos' : 'neg') : 'ns';
      svg.push('<line class="ci ' + cls + '" x1="' + xs[i].toFixed(2) + '" x2="' + xs[i].toFixed(2) + '" y1="' + y(s.ciLow).toFixed(2) + '" y2="' + y(s.ciHigh).toFixed(2) + '"/>');
    });
    specs.forEach(function (s, i) {
      var cls = s.sig ? (s.effect > 0 ? 'pos' : 'neg') : 'ns';
      svg.push('<circle class="pt ' + cls + '" data-i="' + i + '" cx="' + xs[i].toFixed(2) + '" cy="' + ys[i].toFixed(2) + '" r="' + r.toFixed(2) + '"/>');
    });
    svg.push('<circle id="selRing" cx="0" cy="0" r="' + (r + 3.6).toFixed(2) + '" fill="none" stroke="#1b1a17" stroke-width="1.4" display="none"/>');

    // hit overlay
    svg.push('<rect id="chartHit" x="' + (CL - 3) + '" y="' + (CTOP - 16) + '" width="' + (plotW + 6) + '" height="' + (H - CTOP + 12) + '" fill="transparent" style="cursor:crosshair"/>');
    svg.push('</svg>');

    return { svg: svg.join(''), geom: { N: N, step: step, plotW: plotW, xs: xs, ys: ys, H: H, r: r } };
  }

  function eventIndex(evt) {
    var svg = $('specSvg');
    if (!svg || !chartGeom) return null;
    var ctm = svg.getScreenCTM();
    if (!ctm) return null;
    var pt = svg.createSVGPoint();
    pt.x = evt.clientX; pt.y = evt.clientY;
    var p = pt.matrixTransform(ctm.inverse());
    if (p.x < CL || p.x > CW - CR) return null;
    return Math.max(0, Math.min(chartGeom.N - 1, Math.floor((p.x - CL) / chartGeom.step)));
  }

  function updateChartMarks() {
    var res = state.result, g = chartGeom;
    if (!res || !g) return;
    var svg = $('specSvg'); if (!svg) return;
    var bandW = Math.min(g.step, 64);
    function setBand(id, i) {
      var el = svg.querySelector('#' + id); if (!el) return;
      if (i == null) { el.setAttribute('display', 'none'); return; }
      var cx = CL + (i + 0.5) * g.step;
      el.setAttribute('x', Math.max(CL, cx - bandW / 2).toFixed(2));
      el.setAttribute('width', Math.min(bandW, g.plotW).toFixed(2));
      el.setAttribute('display', 'inline');
    }
    setBand('selBand', state.selectedIndex);
    var hov = state.hoverIndex != null && state.hoverIndex !== state.selectedIndex ? state.hoverIndex : null;
    setBand('hoverBand', hov);
    var ring = svg.querySelector('#selRing');
    if (ring) {
      var sel = res.specs[state.selectedIndex];
      if (sel) {
        ring.setAttribute('cx', g.xs[state.selectedIndex].toFixed(2));
        ring.setAttribute('cy', g.ys[state.selectedIndex].toFixed(2));
        ring.setAttribute('display', 'inline');
      } else ring.setAttribute('display', 'none');
    }
  }

  function tagEl(text, cls) { var s = document.createElement('span'); s.className = 'sd-tag ' + (cls || ''); s.textContent = text; return s; }

  function setDetail(index, isTemp) {
    var res = state.result, g = chartGeom;
    if (!res || !g) return;
    var spec = res.specs[index]; if (!spec) return;
    $('sdId').textContent = '方案 #' + String(spec.id).padStart(3, '0') + ' / ' + res.validCount;
    var badge = $('sdBadge');
    var dirWord = spec.effect > 0 ? '正向' : spec.effect < 0 ? '反向' : '为零';
    badge.textContent = (spec.sig ? '显著' : '不显著') + ' · ' + dirWord;
    badge.className = 'sd-badge ' + (spec.sig ? (spec.effect > 0 ? 'is-pos' : 'is-neg') : 'is-ns');

    var covPart = spec.covariates.length ? spec.covariates.join(' + ') : '（不控制任何协变量）';
    $('sdModel').textContent = res.outcome + ' ~ ' + res.group + '（' + res.groupA + ' vs ' + res.groupB + '）' + (spec.covariates.length ? ' + ' + covPart : ' · 无协变量');

    var tags = $('sdTags'); tags.innerHTML = '';
    tags.appendChild(tagEl(spec.outlier === 'all' ? '异常值：保留全部' : '异常值：剔除 |z|>3（−' + spec.removedOutliers + ' 人）', spec.outlier === 'trim3' ? 'is-warn' : ''));
    tags.appendChild(tagEl('n = ' + spec.n + '（' + res.groupA + ' ' + spec.nA + ' / ' + res.groupB + ' ' + spec.nB + '）'));
    tags.appendChild(tagEl('df = ' + spec.df));
    tags.appendChild(tagEl('调整 R² = ' + spec.adjR2.toFixed(2)));

    $('sdEffect').textContent = fmtSigned(spec.effect);
    $('sdCI').textContent = '[' + fmtSigned(spec.ciLow) + ', ' + fmtSigned(spec.ciHigh) + ']';
    $('sdP').textContent = fmtP(spec.p) + (spec.sig ? ' · 显著' : ' · 不显著');
    $('sdN').textContent = spec.n + ' / ' + spec.df;
    $('sdHint').textContent = isTemp ? '悬停预览 · 移开回到固定方案' : '已固定 · 点击其他列切换';
    $('sdId').setAttribute('data-spec-id', spec.id);
    $('specDetail').setAttribute('data-temp', isTemp ? '1' : '0');
  }

  function updateScrollHint() {
    var sc = $('chartScroll'), hint = $('scrollHint');
    if (!sc || !hint) return;
    var need = sc.scrollWidth > sc.clientWidth + 6;
    hint.classList.toggle('is-on', need);
    sc.classList.toggle('is-scrollable', need);
  }

  function renderChart(res) {
    var built = buildChartSVG(res);
    chartGeom = built.geom;
    $('chartHost').innerHTML = built.svg;
    state.selectedIndex = 0; state.hoverIndex = null;

    var hit = $('chartHit'), svg = $('specSvg');
    hit.addEventListener('pointermove', function (evt) {
      if (evt.pointerType === 'touch') return;
      var idx = eventIndex(evt);
      if (idx == null) return;
      if (idx === state.hoverIndex) return;
      state.hoverIndex = idx;
      updateChartMarks();
      setDetail(idx, true);
    });
    hit.addEventListener('pointerleave', function () {
      if (state.hoverIndex == null) return;
      state.hoverIndex = null;
      updateChartMarks();
      setDetail(state.selectedIndex, false);
    });
    hit.addEventListener('click', function (evt) {
      var idx = eventIndex(evt);
      if (idx == null) return;
      state.selectedIndex = idx; state.hoverIndex = null;
      updateChartMarks();
      setDetail(idx, false);
    });
    hit.addEventListener('pointerdown', function (evt) {
      if (evt.pointerType === 'touch') {
        var idx = eventIndex(evt);
        if (idx != null) {
          state.selectedIndex = idx; state.hoverIndex = null;
          updateChartMarks(); setDetail(idx, false);
        }
      }
    });
    updateChartMarks();
    setDetail(0, false);
    updateScrollHint();
    $('chartScroll').scrollLeft = 0;

    var skipBits = Object.keys(res.skippedByReason).map(function (k) { return (SKIP_LABELS[k] || k) + ' ' + res.skippedByReason[k] + ' 个'; }).join('、');
    $('chartFoot').textContent = '共枚举 ' + res.totalEnumerated + ' 个模型：' + res.validCount + ' 个有效、' + res.skippedCount + ' 个被跳过' +
      (res.skippedCount ? '（' + skipBits + '）' : '') + '。空协变量集（只比较两组均值）也参与；填充点 = p < .05，空心点 = 不显著；竖线 = 95% 置信区间。';
  }

  /* ============================== 05 最致命的选择 ============================== */
  function dimLabels(d) {
    if (d.kind === 'covariate') return { withText: '控制「' + d.name + '」', withoutText: '不控制「' + d.name + '」' };
    return { withText: '剔除 |z| > 3', withoutText: '保留全部' };
  }
  function renderFatal(res) {
    var dims = res.dimensions;
    var topHost = $('fatalTop'), listHost = $('dimsList');
    if (!dims.length) {
      topHost.innerHTML = '<div class="panel fatal-empty"><p class="empty-kicker">无可比较的选择</p><p>当前设定下没有二元选择可比较。请至少勾选 1 个协变量，或同时保留两种异常值处理方式，然后再看「做 / 不做这个选择」的显著率差。</p></div>';
      listHost.innerHTML = '';
      return;
    }
    var top = dims[0];
    var tl = dimLabels(top);
    var topGap = pp(top.gap);
    topHost.innerHTML =
      '<article class="fatal-card' + (top.gap > 0 ? '' : ' is-tie') + '">' +
        '<div class="fatal-copy">' +
          '<p class="fatal-kicker"><span class="fk-line" aria-hidden="true"></span>THE MOST CONSEQUENTIAL CHOICE</p>' +
          '<h3 class="fatal-title">' + esc(top.title) + '</h3>' +
          '<p class="fatal-lede">' + esc(tl.withText) + '：<strong>' + pct(top.withRate) + '</strong> 的模型显著（' + top.withSig + '/' + top.withN + '）；' +
            esc(tl.withoutText) + '：<strong>' + pct(top.withoutRate) + '</strong> 的模型显著（' + top.withoutSig + '/' + top.withoutN + '）。</p>' +
          '<p class="fatal-gap"><span class="fg-num">' + topGap + '</span><span class="fg-unit">个百分点的<br>显著率差距</span></p>' +
          '<p class="fatal-caveat">这是把所有模型按这一个选择分成两半后做的边际比较，不是“控制它就能让结果显著”的因果结论；其他选择与样本量差异也可能混在其中。</p>' +
        '</div>' +
        '<div class="fatal-bars" role="img" aria-label="' + esc(tl.withText + ' 时显著率 ' + pct(top.withRate) + '，' + tl.withoutText + ' 时 ' + pct(top.withoutRate)) + '">' +
          barRow(tl.withText, top.withRate, top.withSig, top.withN, 'with') +
          barRow(tl.withoutText, top.withoutRate, top.withoutSig, top.withoutN, 'without') +
        '</div>' +
      '</article>';

    var rows = dims.map(function (d, i) {
      var lb = dimLabels(d);
      return '<div class="dim-row' + (i === 0 ? ' is-top' : '') + '" role="listitem">' +
        '<div class="dim-name"><span class="dim-rank">' + String(i + 1).padStart(2, '0') + '</span><span>' + esc(d.title) + '</span>' + (i === 0 ? '<span class="dim-flag">最致命</span>' : '') + '</div>' +
        '<div class="dim-bars-mini">' +
          '<div class="db"><span class="db-label">' + esc(lb.withText) + '</span><span class="db-track"><span class="db-fill" style="width:' + (d.withRate * 100).toFixed(1) + '%"></span></span><span class="db-val">' + pct(d.withRate) + '<small>' + d.withSig + '/' + d.withN + '</small></span></div>' +
          '<div class="db"><span class="db-label">' + esc(lb.withoutText) + '</span><span class="db-track"><span class="db-fill alt" style="width:' + (d.withoutRate * 100).toFixed(1) + '%"></span></span><span class="db-val">' + pct(d.withoutRate) + '<small>' + d.withoutSig + '/' + d.withoutN + '</small></span></div>' +
        '</div>' +
        '<div class="dim-gap"><strong>' + pp(d.gap) + '</strong><span>个百分点</span></div>' +
      '</div>';
    }).join('');
    listHost.innerHTML = '<div class="dims-columns" aria-hidden="true"><span>选择</span><span>该组方案的显著率（显著方案 / 该组方案）</span><span>差距</span></div><div role="list">' + rows + '</div>';
  }
  function barRow(label, rate, sig, n, cls) {
    var w = Math.max(0, Math.min(100, rate * 100));
    return '<div class="bar-row">' +
      '<div class="bar-meta"><span class="bar-label">' + esc(label) + '</span><span class="bar-rate">' + pct(rate) + '</span></div>' +
      '<div class="bar-track"><span class="bar-fill ' + cls + '" style="width:' + w.toFixed(1) + '%"></span></div>' +
      '<div class="bar-count">' + sig + ' / ' + n + ' 个方案显著</div>' +
    '</div>';
  }

  /* ============================== 06 细账 ============================== */
  function renderLedger(res) {
    var ss = res.sampleSummary;
    $('sampleTableBody').innerHTML = ss.map(function (s) {
      return '<tr><th scope="row">' + esc(s.label) + (s.key === 'trim3' && s.removed ? ' <span class="muted">（剔除 ' + s.removed + ' 人）</span>' : '') + '</th>' +
        '<td>' + s.specs + '</td><td>' + s.nMin + '–' + s.nMax + '</td>' +
        '<td><strong>' + pct(s.sigRate) + '</strong> <span class="muted">' + s.sigCount + '/' + s.specs + '</span></td></tr>';
    }).join('');
    var oi = res.outlierInfo;
    $('sampleNote').textContent = '原始结局（n = ' + oi.n + '）：均值 ' + oi.mean.toFixed(1) + '，样本 SD ' + oi.sd.toFixed(2) + '；按 |z| > ' + oi.threshold + ' 共标记 ' + oi.removed + ' 行。各模型的 n 还取决于所选协变量的缺失。';

    $('covCountBody').innerHTML = res.covCountSummary.map(function (s) {
      return '<tr><th scope="row">' + s.covCount + ' 个</th><td>' + s.specs + '</td><td>' + s.nMin + '–' + s.nMax + '</td>' +
        '<td>' + pct(s.sigRate) + ' <span class="muted">' + s.sigCount + '/' + s.specs + '</span></td></tr>';
    }).join('');

    var flips = res.flips.slice(0, 3);
    if (!flips.length) {
      $('flipsList').innerHTML = '<p class="flips-empty">在当前选择集里，没有出现「只差一个选择、显著性就翻转」的成对方案。这通常意味着你的结论对这里的选择相对不敏感——但仍请看 04 的显著比例。</p>';
      $('flipsNote').textContent = '';
    } else {
      $('flipsList').innerHTML = flips.map(function (f, i) {
        var baseL = f.kind === 'covariate' ? '不控制「' + f.name + '」' : '保留全部观测';
        var cmpL = f.kind === 'covariate' ? '控制「' + f.name + '」' : '剔除 |z| > 3';
        var head = f.kind === 'covariate' ? '是否控制「' + f.name + '」' : '是否剔除 |z| > 3 的异常值';
        return '<article class="flip">' +
          '<div class="flip-head"><span class="flip-or">只差</span><strong>' + esc(head) + '</strong><span class="flip-delta">|Δ效应| ' + Math.abs(f.deltaEffect).toFixed(2) + '</span></div>' +
          '<div class="flip-pair">' +
            flipSide(baseL, f.base, false) +
            '<span class="flip-arrow" aria-hidden="true">→</span>' +
            flipSide(cmpL, f.compare, true) +
          '</div>' +
        '</article>';
      }).join('');
      var totalFlips = res.flipsTotal != null ? res.flipsTotal : res.flips.length;
      $('flipsNote').textContent = '按 |Δ效应| 从大到小展示前 3 对；当前设定下共找到 ' + totalFlips + ' 对“只差一个选择、显著性翻转”的方案。注意：加上/去掉一个协变量时，样本量也可能随之变化。';
    }
  }
  function flipSide(label, s, highlight) {
    return '<div class="flip-side ' + (s.sig ? 'is-sig' : 'is-ns') + (highlight ? ' is-cmp' : '') + '">' +
      '<div class="fs-top"><span class="fs-label">' + esc(label) + '</span><span class="fs-verdict">' + (s.sig ? '显著' : '不显著') + '</span></div>' +
      '<div class="fs-effect">' + fmtSigned(s.effect) + ' <span class="fs-ci">[' + fmtSigned(s.ciLow) + ', ' + fmtSigned(s.ciHigh) + ']</span></div>' +
      '<div class="fs-meta">p ' + (s.p < 0.0001 ? '< 0.0001' : '= ' + fmtP(s.p)) + ' · n = ' + s.n + (s.outlier === 'trim3' ? ' · 剔除异常值' : '') + '</div>' +
    '</div>';
  }

  /* ============================== 导出 / 复制 ============================== */
  function verdictText() {
    var res = state.result; if (!res) return '';
    var v = res.verdict;
    var lines = [];
    lines.push('稳不稳 · 数据结论稳健性体检（v' + Stats.VERSION + '）');
    lines.push('数据：' + (state.isDemo ? '模拟数据（仅演示，120 名虚构学生）' : '本地上传 · ' + state.fileName));
    lines.push('');
    lines.push('【结论】' + v.label + ' — ' + v.headline);
    lines.push(v.sentence);
    lines.push(res.directionNote);
    lines.push('');
    lines.push('结局：' + res.outcome + '；分组：' + res.group + '；效应方向：' + res.groupA + ' − ' + res.groupB);
    lines.push('协变量：' + (res.covariates.length ? res.covariates.join('、') : '无') + '；异常值政策：' + res.outlierPolicies.map(function (p) { return p === 'all' ? '保留全部' : '剔除 |z|>3'; }).join(' / '));
    lines.push('模型：枚举 ' + res.totalEnumerated + ' 个，有效 ' + res.validCount + ' 个，跳过 ' + res.skippedCount + ' 个；n 范围 ' + res.sampleN.min + '–' + res.sampleN.max + '。');
    lines.push('');
    if (res.dimensions.length) {
      var d = res.dimensions[0], lb = dimLabels(d);
      lines.push('【最致命的选择】' + d.title + '：' + lb.withText + ' ' + pct(d.withRate) + ' 显著（' + d.withSig + '/' + d.withN + '）；' + lb.withoutText + ' ' + pct(d.withoutRate) + ' 显著（' + d.withoutSig + '/' + d.withoutN + '）；差 ' + pp(d.gap) + ' 个百分点。');
    } else {
      lines.push('【最致命的选择】无二元选择可比较。');
    }
    lines.push('');
    lines.push('不是判定对错，是让你看到结论有多依赖分析选择。');
    lines.push('局限：只涵盖线性可加模型与你选定的选择集；p<.05 是约定；未做多重比较校正；不能说明因果；' + (state.isDemo ? '示例为模拟数据。' : '逐模型成列删除可能引入偏差。'));
    return lines.join('\n');
  }

  function buildExportJSON() {
    var res = state.result; if (!res) return null;
    return {
      tool: '稳不稳', version: Stats.VERSION, generatedAt: new Date().toISOString(),
      data: {
        source: state.isDemo ? 'simulated_demo' : 'local_upload', fileName: state.fileName,
        isSimulated: state.isDemo, note: state.isDemo ? '模拟数据，仅演示，不是真实研究发现' : '用户本地上传；数据没有离开浏览器',
        rows: state.parsed.rows.length, columns: state.parsed.columns
      },
      config: {
        outcome: res.outcome, group: res.group, groupA: res.groupA, groupB: res.groupB,
        covariates: res.covariates, outlierPolicies: res.outlierPolicies,
        alpha: res.alpha, zThreshold: res.zThreshold, effectDefinition: 'adjusted mean(' + res.groupA + ') − mean(' + res.groupB + ')'
      },
      outcomeSummary: {
        rawN: res.outlierInfo.n, mean: res.outlierInfo.mean, sampleSD: res.outlierInfo.sd,
        zThreshold: res.outlierInfo.threshold, zOutliersRemoved: res.outlierInfo.removed
      },
      verdict: res.verdict,
      counts: {
        totalEnumerated: res.totalEnumerated, validSpecs: res.validCount, skippedSpecs: res.skippedCount,
        skippedByReason: res.skippedByReason, flipsTotal: res.flipsTotal, sampleN: res.sampleN
      },
      mostConsequentialChoices: res.dimensions,
      flips: res.flips.map(function (f) {
        return {
          kind: f.kind, name: f.name, deltaEffect: f.deltaEffect,
          base: { label: 'without', n: f.base.n, effect: f.base.effect, ciLow: f.base.ciLow, ciHigh: f.base.ciHigh, p: f.base.p, sig: f.base.sig, covariates: f.base.covariates, outlier: f.base.outlier },
          compare: { label: 'with', n: f.compare.n, effect: f.compare.effect, ciLow: f.compare.ciLow, ciHigh: f.compare.ciHigh, p: f.compare.p, sig: f.compare.sig, covariates: f.compare.covariates, outlier: f.compare.outlier }
        };
      }),
      sampleSummary: res.sampleSummary, covariateCountSummary: res.covCountSummary,
      specs: res.specs.map(function (s) {
        return {
          id: s.id, rank: s.rank, covariates: s.covariates, outlier: s.outlier, n: s.n, nA: s.nA, nB: s.nB,
          removedOutliers: s.removedOutliers, effect: s.effect, se: s.se, t: s.t, p: s.p,
          ciLow: s.ciLow, ciHigh: s.ciHigh, df: s.df, r2: s.r2, adjR2: s.adjR2, sig: s.sig, direction: s.direction
        };
      }),
      limitations: [
        'Linear additive OLS only; no interactions, nonlinearity, transformations or robust regression.',
        'Choice set is user-defined and not exhaustive.',
        'p < .05 is a convention; no multiple-comparison correction; exploratory.',
        'Observational associations are not causal.',
        'Listwise deletion can bias when missingness is not at random.',
        state.isDemo ? 'Demo data are simulated and for illustration only.' : 'User-uploaded data; analysis not independently validated.'
      ]
    };
  }

  function showToast(msg) {
    var t = $('toast'); if (!t) return;
    t.textContent = msg; t.classList.add('is-on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.classList.remove('is-on'); }, 2400);
  }

  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text).then(function () { return true; }, function () { return legacyCopy(text); });
    }
    return Promise.resolve(legacyCopy(text));
  }
  function legacyCopy(text) {
    try {
      var ta = document.createElement('textarea');
      ta.value = text; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.left = '-9999px'; ta.style.top = '0';
      document.body.appendChild(ta); ta.select(); ta.setSelectionRange(0, ta.value.length);
      var ok = document.execCommand('copy'); document.body.removeChild(ta); return ok;
    } catch (e) { return false; }
  }

  /* ============================== 事件 ============================== */
  function onOutcomeChange() {
    readControls();
    var cfg = state.config;
    var gCands = groupCandidates(cfg.outcome);
    if (gCands.indexOf(cfg.group) < 0) cfg.group = gCands[0] || null;
    if (cfg.group) {
      var lv = Stats.binaryLevels(colValues(cfg.group));
      if (lv.indexOf(cfg.groupA) < 0) cfg.groupA = lv[0];
    }
    var cCands = covCandidates(cfg.outcome, cfg.group);
    cfg.covariates = cfg.covariates.filter(function (c) { return cCands.indexOf(c) >= 0; });
    if (!cfg.covariates.length && cCands.length) cfg.covariates = cCands.slice(0, Stats.MAX_COVARIATES);
    renderControls();
    scheduleRun();
  }
  function onGroupChange() {
    readControls();
    var cfg = state.config;
    var lv = cfg.group ? Stats.binaryLevels(colValues(cfg.group)) : [];
    cfg.groupA = lv[0] || null;
    var cCands = covCandidates(cfg.outcome, cfg.group);
    cfg.covariates = cfg.covariates.filter(function (c) { return cCands.indexOf(c) >= 0; });
    if (!cfg.covariates.length && cCands.length) cfg.covariates = cCands.slice(0, Stats.MAX_COVARIATES);
    renderControls();
    scheduleRun();
  }
  function onChipChange(evt) {
    var target = evt.target;
    if (!target || target.type !== 'checkbox') return;
    var inputs = Array.prototype.slice.call($('covChips').querySelectorAll('input[data-cov]'));
    var checked = inputs.filter(function (i) { return i.checked; });
    if (checked.length > Stats.MAX_COVARIATES) {
      target.checked = false;
      showToast('最多同时纳入 ' + Stats.MAX_COVARIATES + ' 个协变量。先取消一个，再勾选它。');
    }
    readControls();
    updateChipAvailability();
    updateDynamicNotes();
    scheduleRun();
  }
  function initEvents() {
    $('outcomeSelect').addEventListener('change', onOutcomeChange);
    $('groupSelect').addEventListener('change', onGroupChange);
    $('directionSelect').addEventListener('change', function () { readControls(); updateDynamicNotes(); scheduleRun(); });
    $('covChips').addEventListener('change', onChipChange);
    $('outlierTrim').addEventListener('change', function () { readControls(); updateDynamicNotes(); scheduleRun(); });

    $('configForm').addEventListener('submit', function (evt) {
      evt.preventDefault();
      clearTimeout(runTimer);
      runNow();
      safeScroll('verdict');
    });

    $('loadDemo').addEventListener('click', function () { loadDemo(); });
    $('heroUpload').addEventListener('click', function () { $('fileInput').click(); });
    $('dropzone').addEventListener('click', function () { $('fileInput').click(); });
    $('fileInput').addEventListener('change', function () {
      var f = this.files && this.files[0];
      this.value = '';
      if (f) handleFile(f);
    });

    // drag & drop on the dropzone and guard the rest of the page
    var dz = $('dropzone');
    ['dragenter', 'dragover'].forEach(function (ev) {
      dz.addEventListener(ev, function (e) { e.preventDefault(); e.stopPropagation(); dz.classList.add('is-drag'); });
    });
    ['dragleave', 'drop'].forEach(function (ev) {
      dz.addEventListener(ev, function (e) { e.preventDefault(); e.stopPropagation(); dz.classList.remove('is-drag'); });
    });
    dz.addEventListener('drop', function (e) {
      var dt = e.dataTransfer;
      if (dt && dt.files && dt.files[0]) handleFile(dt.files[0]);
    });
    window.addEventListener('dragover', function (e) { if (e.dataTransfer && Array.prototype.indexOf.call(e.dataTransfer.types || [], 'Files') >= 0) e.preventDefault(); });
    window.addEventListener('drop', function (e) { if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length) e.preventDefault(); });

    $('runBtn').addEventListener('click', function () { clearTimeout(runTimer); });

    // detail navigation
    $('specPrev').addEventListener('click', function () { stepSelection(-1); });
    $('specNext').addEventListener('click', function () { stepSelection(1); });

    // export
    $('copyVerdict').addEventListener('click', function () {
      var text = verdictText();
      if (!text) return;
      copyText(text).then(function (ok) {
        if (ok) { showToast('结论已复制到剪贴板。'); }
        else {
          // last resort: select a temporary textarea so the user can copy manually
          var ta = document.createElement('textarea'); ta.value = text; ta.style.position = 'fixed'; ta.style.left = '-9999px';
          document.body.appendChild(ta); ta.select();
          showToast('浏览器不允许自动复制，已选中文本，请按 Ctrl+C。');
          setTimeout(function () { if (ta.parentNode) ta.parentNode.removeChild(ta); }, 6000);
        }
      });
    });
    $('downloadJson').addEventListener('click', function () {
      var data = buildExportJSON(); if (!data) return;
      try {
        var blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json;charset=utf-8' });
        var url = URL.createObjectURL(blob);
        var a = document.createElement('a');
        var now = new Date();
        var stamp = now.getFullYear() + String(now.getMonth() + 1).padStart(2, '0') + String(now.getDate()).padStart(2, '0') + '-' + String(now.getHours()).padStart(2, '0') + String(now.getMinutes()).padStart(2, '0');
        a.href = url; a.download = '稳不稳-体检摘要-' + stamp + '.json';
        document.body.appendChild(a); a.click(); document.body.removeChild(a);
        setTimeout(function () { URL.revokeObjectURL(url); }, 1500);
        showToast('已下载 JSON 摘要（包含全部 ' + data.specs.length + ' 个模型）。');
      } catch (e) { showToast('下载失败：' + (e && e.message ? e.message : '未知错误')); }
    });


    // report kit: take-away copy + print
    $('jumpReport').addEventListener('click', function () {
      var rk = $('reportKit'); if (!rk) return;
      var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      rk.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'center' });
    });
    $('printReport').addEventListener('click', function () { window.print(); });
    $('reportKit').addEventListener('click', function (evt) {
      var b = evt.target.closest ? evt.target.closest('[data-rk-copy]') : null;
      if (!b) return;
      var texts = reportTexts(); if (!texts) return;
      var key = b.getAttribute('data-rk-copy');
      var text = key === 'all' ? texts.all : texts[key];
      if (!text) return;
      copyText(text).then(function (ok) {
        var msg = ok ? '已复制 ' + (key === 'all' ? '整段报告' : ({ result: '结果句', method: '方法句', limits: '边界句' }[key] || '文本')) + '。' : '浏览器不允许自动复制，请手动选择文本。';
        var st = $('rkStatus'); if (st) st.textContent = msg + ' ✓';
        showToast(msg);
      });
    });

    window.addEventListener('resize', function () { updateScrollHint(); });

    // uploaded file loading feedback
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && state.hoverIndex != null) { state.hoverIndex = null; updateChartMarks(); setDetail(state.selectedIndex, false); }
    });
  }

  function stepSelection(delta) {
    var res = state.result; if (!res || !chartGeom) return;
    var n = res.specs.length;
    state.selectedIndex = (state.selectedIndex + delta + n) % n;
    state.hoverIndex = null;
    updateChartMarks(); setDetail(state.selectedIndex, false);
    // keep the selected column visible on narrow screens
    var sc = $('chartScroll');
    if (sc && sc.scrollWidth > sc.clientWidth + 6) {
      var targetX = chartGeom.xs[state.selectedIndex];
      var svg = $('specSvg');
      if (svg) {
        var rect = svg.getBoundingClientRect();
        var ratio = rect.width / CW;
        var px = rect.left + targetX * ratio;
        var scRect = sc.getBoundingClientRect();
        if (px < scRect.left + 40 || px > scRect.right - 40) sc.scrollLeft += (px - (scRect.left + scRect.width / 2));
      }
    }
  }

  async function handleFile(file) {
    var notice = $('dataNotice');
    function fail(msg) { notice.textContent = msg; notice.className = 'notice notice-err'; }
    if (!file) return;
    if (!/\.(csv|txt)$/i.test(file.name || '')) { fail('只支持 CSV 文件（.csv）。请检查文件后重试。'); return; }
    if (file.size > 20 * 1024 * 1024) { fail('文件超过 20 MB。这个版本面向小规模研究数据；请先裁剪到需要的列与行。'); return; }
    try {
      var buf = await file.arrayBuffer();
      var text = decodeBuffer(buf);
      var parsed = Stats.parseCSV(text);
      if (!parsed.columns.length) throw new Error(parsed.warnings && parsed.warnings.length ? parsed.warnings.join('；') : '没有读到列名');
      if (parsed.rows.length < 2) throw new Error('至少需要 2 行数据才能分析');
      applyDataset(parsed, { isDemo: false, fileName: file.name });
      if (state.lastRunOk) { setTimeout(function () { safeScroll('settings'); }, 80); }
      else { setTimeout(function () { safeScroll('settings'); }, 80); }
    } catch (err) {
      fail('读取失败：' + (err && err.message ? err.message : '未知错误') + '。当前数据没有被替换，可以修改后重试。');
    }
  }

  function loadDemo() {
    if (!Demo || !Demo.csv) { $('dataNotice').textContent = '内置示例没有载入（缺少 demo-data.js）。'; $('dataNotice').className = 'notice notice-err'; return; }
    try {
      var parsed = Stats.parseCSV(Demo.csv);
      applyDataset(parsed, { isDemo: true, fileName: 'demo.csv' });
      $('dataNotice').textContent = '已载入模拟数据（120 名模拟学生，仅演示）。数据完全虚构，不是真实研究发现。';
      $('dataNotice').className = 'notice notice-ok';
    } catch (err) {
      $('dataNotice').textContent = '示例数据载入失败：' + (err && err.message ? err.message : '未知错误');
      $('dataNotice').className = 'notice notice-err';
    }
  }

  /* ============================== 启动 ============================== */
  function init() {
    initEvents();
    loadDemo();
    // 页面通过 file:// 打开时也完全可用；无需 fetch。
  }

  window.WenApp = {
    state: state,
    runNow: runNow,
    loadDemo: loadDemo,
    getResult: function () { return state.result; },
    getChartGeom: function () { return chartGeom; },
    verdictText: verdictText,
    reportTexts: reportTexts,
    buildExportJSON: buildExportJSON
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
