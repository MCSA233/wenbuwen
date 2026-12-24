/*!
 * 稳不稳 · stats.js — 零依赖统计与 CSV 内核（浏览器 / Node 通用）
 * UMD: 浏览器挂到 globalThis.WenStats；Node 可 require()
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.WenStats = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  var VERSION = '0.1.0';
  var ALPHA = 0.05;
  var Z_THRESHOLD = 3;
  var MAX_COVARIATES = 6;
  var MIN_N = 10;

  /* ---------- CSV ---------- */
  function parseCSV(text) {
    if (typeof text !== 'string') throw new TypeError('CSV 内容必须是文本');
    text = text.replace(/^\uFEFF/, '');
    var records = [], row = [], field = '', inQuotes = false, i = 0, warnings = [];
    var textTrim = text.trim();
    if (!textTrim) return { columns: [], rows: [], warnings: ['文件是空的'], ragged: 0 };
    function pushRow() {
      var allEmpty = row.every(function (c) { return String(c).trim() === ''; });
      if (!allEmpty) records.push(row);
      row = [];
    }
    while (i < text.length) {
      var ch = text[i];
      if (inQuotes) {
        if (ch === '"') {
          if (text[i + 1] === '"') { field += '"'; i += 2; continue; }
          inQuotes = false; i++; continue;
        }
        if (ch === '\r') {
          if (text[i + 1] === '\n') i++;
          field += '\n'; i++; continue;
        }
        field += ch; i++; continue;
      }
      if (ch === '"' && field === '') { inQuotes = true; i++; continue; }
      if (ch === ',') { row.push(field); field = ''; i++; continue; }
      if (ch === '\r' || ch === '\n') {
        if (ch === '\r' && text[i + 1] === '\n') i++;
        row.push(field); field = ''; pushRow(); i++; continue;
      }
      field += ch; i++;
    }
    if (inQuotes) warnings.push('有未闭合的引号，已按到文件末尾处理');
    if (field !== '' || row.length > 0) { row.push(field); pushRow(); }
    if (!records.length) return { columns: [], rows: [], warnings: ['没有可读取的数据行'], ragged: 0 };

    var rawHeader = records.shift().map(function (h) { return String(h).trim(); });
    var seen = new Map(), columns = [];
    rawHeader.forEach(function (h, idx) {
      var base = h || ('列 ' + (idx + 1));
      var n = seen.get(base) || 0;
      seen.set(base, n + 1);
      columns.push(n === 0 ? base : base + '（' + (n + 1) + '）');
    });
    if (!columns.length) return { columns: [], rows: [], warnings: ['表头为空'], ragged: 0 };

    var rows = [], short = 0, long = 0;
    records.forEach(function (rec) {
      if (rec.length > columns.length) { long++; rec = rec.slice(0, columns.length); }
      else if (rec.length < columns.length) { short++; rec = rec.concat(new Array(columns.length - rec.length).fill('')); }
      rows.push(rec);
    });
    if (long) warnings.push(long + ' 行多出表头列，已忽略多余字段');
    if (short) warnings.push(short + ' 行字段不足，已按缺失补齐');
    return { columns: columns, rows: rows, warnings: warnings, ragged: long + short };
  }

  /* ---------- 缺失 / 数值 / 列类型 ---------- */
  var MISSING_WORDS = ['na', 'n/a', 'nan', 'null', 'none', '缺失', '.'];
  function isMissing(v) {
    if (v === null || v === undefined) return true;
    if (typeof v === 'number') return !isFinite(v);
    var s = String(v).trim();
    if (s === '') return true;
    return MISSING_WORDS.indexOf(s.toLowerCase()) !== -1;
  }
  function toNumber(v) {
    if (isMissing(v)) return null;
    var s = String(v).trim();
    var n = Number(s);
    return Number.isFinite(n) ? n : null;
  }
  function analyzeColumns(parsed) {
    return parsed.columns.map(function (name, idx) {
      var vals = parsed.rows.map(function (r) { return r[idx]; });
      var nonMissing = 0, nums = 0, min = Infinity, max = -Infinity, sum = 0;
      var levels = [], seen = new Set(), moreThan12 = false;
      vals.forEach(function (v) {
        if (isMissing(v)) return;
        nonMissing++;
        var n = toNumber(v);
        if (n !== null) { nums++; sum += n; if (n < min) min = n; if (n > max) max = n; }
        var s = String(v).trim();
        if (!seen.has(s)) {
          seen.add(s);
          if (levels.length < 13) levels.push(s);
          else moreThan12 = true;
        }
      });
      var kind = 'categorical';
      if (nonMissing === 0) kind = 'empty';
      else if (nums === nonMissing && nonMissing >= 2) kind = 'numeric';
      return {
        name: name, index: idx, kind: kind, nonMissing: nonMissing, missing: vals.length - nonMissing,
        levels: levels.slice(0, 12), distinctCount: seen.size, moreThan12: moreThan12,
        min: nums ? min : null, max: nums ? max : null, mean: nums ? sum / nums : null
      };
    });
  }
  function binaryLevels(vals) {
    var out = [], seen = new Set();
    for (var i = 0; i < vals.length; i++) {
      if (isMissing(vals[i])) continue;
      var s = String(vals[i]).trim();
      if (!seen.has(s)) { seen.add(s); out.push(s); }
      if (out.length > 2) return out;
    }
    return out;
  }
  function suggestConfig(parsed) {
    var meta = analyzeColumns(parsed);
    var numeric = meta.filter(function (m) { return m.kind === 'numeric'; });
    var outcomes = numeric.map(function (m) { return m.name; });
    var outcome = null;
    for (var i = 0; i < meta.length; i++) {
      if (meta[i].kind === 'numeric') { outcome = meta[i].name; break; }
    }
    var group = null, groupLevels = [];
    meta.forEach(function (m) {
      if (outcome && m.name === outcome) return;
      if (m.distinctCount === 2) {
        var lv = binaryLevels(parsed.rows.map(function (r) { return r[m.index]; }));
        if (lv.length === 2 && !group) { group = m.name; groupLevels = lv; }
      }
    });
    var covariates = numeric.filter(function (m) { return m.name !== outcome && m.name !== group; }).slice(0, MAX_COVARIATES).map(function (m) { return m.name; });
    return { outcome: outcome, group: group, groupA: groupLevels[0] || null, groupB: groupLevels[1] || null, covariates: covariates, outliers: ['all', 'trim3'] };
  }

  /* ---------- 数学工具 ---------- */
  function mean(a) { var s = 0; for (var i = 0; i < a.length; i++) s += a[i]; return s / a.length; }
  function sampleSD(a) {
    var n = a.length; if (n < 2) return NaN;
    var m = mean(a), s = 0;
    for (var i = 0; i < n; i++) { var d = a[i] - m; s += d * d; }
    return Math.sqrt(s / (n - 1));
  }
  function median(a) {
    if (!a.length) return NaN;
    var b = a.slice().sort(function (x, y) { return x - y; });
    var m = Math.floor(b.length / 2);
    return b.length % 2 ? b[m] : (b[m - 1] + b[m]) / 2;
  }

  /* ---------- 不完全 Beta / t 分布 ---------- */
  var LANCZOS = [0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313,
    -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
  function lgamma(x) {
    if (x < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * x)) - lgamma(1 - x);
    x -= 1;
    var a = LANCZOS[0], t = x + 7.5;
    for (var i = 1; i < 9; i++) a += LANCZOS[i] / (x + i);
    return 0.5 * Math.log(2 * Math.PI) + (x + 0.5) * Math.log(t) - t + Math.log(a);
  }
  function betacf(a, b, x) {
    var MAXIT = 500, EPS = 3e-14, FPMIN = 1e-300;
    var qab = a + b, qap = a + 1, qam = a - 1;
    var c = 1, d = 1 - qab * x / qap;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    d = 1 / d;
    var h = d;
    for (var m = 1; m <= MAXIT; m++) {
      var m2 = 2 * m;
      var aa = m * (b - m) * x / ((qam + m2) * (a + m2));
      d = 1 + aa * d; if (Math.abs(d) < FPMIN) d = FPMIN;
      c = 1 + aa / c; if (Math.abs(c) < FPMIN) c = FPMIN;
      d = 1 / d; h *= d * c;
      aa = -(a + m) * (qab + m) * x / ((a + m2) * (qap + m2));
      d = 1 + aa * d; if (Math.abs(d) < FPMIN) d = FPMIN;
      c = 1 + aa / c; if (Math.abs(c) < FPMIN) c = FPMIN;
      d = 1 / d;
      var del = d * c; h *= del;
      if (Math.abs(del - 1) < EPS) break;
    }
    return h;
  }
  function betainc(a, b, x) {
    if (!(a > 0) || !(b > 0)) return NaN;
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    var lbt = lgamma(a + b) - lgamma(a) - lgamma(b) + a * Math.log(x) + b * Math.log(1 - x);
    var bt = Math.exp(lbt);
    if (x < (a + 1) / (a + b + 2)) return bt * betacf(a, b, x) / a;
    return 1 - bt * betacf(b, a, 1 - x) / b;
  }
  function tCDF(t, df) {
    if (!(df > 0) || !isFinite(t)) return NaN;
    if (t === 0) return 0.5;
    var x = df / (df + t * t);
    var half = 0.5 * betainc(df / 2, 0.5, x);
    return t > 0 ? 1 - half : half;
  }
  function tTwoSidedP(t, df) {
    if (!(df > 0) || !Number.isFinite(t)) return NaN;
    if (t === 0) return 1;
    return betainc(df / 2, 0.5, df / (df + t * t));
  }
  var tqCache = {};
  function tQuantile(p, df) {
    if (!(p > 0 && p < 1) || !(df > 0)) return NaN;
    if (p === 0.5) return 0;
    if (p < 0.5) return -tQuantile(1 - p, df);
    var key = p + '|' + df;
    if (tqCache[key] !== undefined) return tqCache[key];
    var lo = 0, hi = 1;
    while (tCDF(hi, df) < p && hi < 1e12) hi *= 2;
    for (var i = 0; i < 100; i++) {
      var mid = (lo + hi) / 2;
      if (tCDF(mid, df) < p) lo = mid; else hi = mid;
    }
    tqCache[key] = (lo + hi) / 2;
    return tqCache[key];
  }

  /* ---------- QR 分解 OLS ---------- */
  function invertUpper(R) {
    var n = R.length, inv = [];
    for (var i = 0; i < n; i++) inv.push(new Array(n).fill(0));
    for (var i2 = n - 1; i2 >= 0; i2--) {
      inv[i2][i2] = 1 / R[i2][i2];
      for (var j = i2 + 1; j < n; j++) {
        var s = 0;
        for (var k = i2 + 1; k <= j; k++) s += R[i2][k] * inv[k][j];
        inv[i2][j] = -s / R[i2][i2];
      }
    }
    return inv;
  }
  function ols(y, X) {
    if (!Array.isArray(y) || !Array.isArray(X) || !X.length) throw new Error('OLS 输入为空');
    var n = y.length, p = X[0].length;
    if (n !== X.length) throw new Error('X 与 y 行数不一致');
    if (n <= p) throw new Error('自由度不足 (n <= p)');
    for (var r = 0; r < n; r++) {
      if (!Number.isFinite(y[r]) || X[r].length !== p) throw new Error('OLS 输入含非有限值');
      for (var c = 0; c < p; c++) if (!Number.isFinite(X[r][c])) throw new Error('OLS 输入含非有限值');
    }
    var A = X.map(function (row) { return row.slice(); });
    var b = y.slice();
    var scale = new Array(p);
    for (var j = 0; j < p; j++) {
      var s = 0;
      for (var i = 0; i < n; i++) s += A[i][j] * A[i][j];
      s = Math.sqrt(s);
      if (s < 1e-12) throw new Error('设计矩阵存在零列（共线）');
      scale[j] = s;
      for (var i2 = 0; i2 < n; i2++) A[i2][j] /= s;
    }
    for (var k = 0; k < p; k++) {
      var normx = 0;
      for (var i3 = k; i3 < n; i3++) normx += A[i3][k] * A[i3][k];
      normx = Math.sqrt(normx);
      if (!(normx > 1e-9)) throw new Error('设计矩阵共线或近似共线');
      var alpha = A[k][k] > 0 ? -normx : normx;
      var v = new Array(n - k);
      v[0] = A[k][k] - alpha;
      for (var i4 = k + 1; i4 < n; i4++) v[i4 - k] = A[i4][k];
      var vnorm2 = 0;
      for (var i5 = 0; i5 < v.length; i5++) vnorm2 += v[i5] * v[i5];
      if (vnorm2 > 1e-30) {
        var factor = 2 / vnorm2;
        for (var j2 = k; j2 < p; j2++) {
          var dot = 0;
          for (var i6 = k; i6 < n; i6++) dot += v[i6 - k] * A[i6][j2];
          var f = factor * dot;
          for (var i7 = k; i7 < n; i7++) A[i7][j2] -= f * v[i7 - k];
        }
        var dotb = 0;
        for (var i8 = k; i8 < n; i8++) dotb += v[i8 - k] * b[i8];
        var fb = factor * dotb;
        for (var i9 = k; i9 < n; i9++) b[i9] -= fb * v[i9 - k];
      }
      A[k][k] = alpha;
      for (var i10 = k + 1; i10 < n; i10++) A[i10][k] = 0;
    }
    var R = [];
    for (var r2 = 0; r2 < p; r2++) R.push(A[r2].slice(0, p));
    for (var d = 0; d < p; d++) if (!(Math.abs(R[d][d]) > 1e-9)) throw new Error('设计矩阵共线或近似共线');
    var gamma = new Array(p).fill(0);
    for (var ii = p - 1; ii >= 0; ii--) {
      var sum = b[ii];
      for (var jj = ii + 1; jj < p; jj++) sum -= R[ii][jj] * gamma[jj];
      gamma[ii] = sum / R[ii][ii];
    }
    var beta = gamma.map(function (g, idx) { return g / scale[idx]; });
    var sse = 0, ybar = mean(y), sst = 0;
    for (var rr = 0; rr < n; rr++) {
      var fit = 0;
      for (var cc = 0; cc < p; cc++) fit += X[rr][cc] * beta[cc];
      var res = y[rr] - fit;
      sse += res * res;
      var yd = y[rr] - ybar; sst += yd * yd;
    }
    var df = n - p;
    var sigma2 = sse / df;
    var Rinv = invertUpper(R);
    var cov = [], se = [], tstat = [], pval = [], ciLo = [], ciHi = [];
    for (var a = 0; a < p; a++) {
      cov.push(new Array(p));
      for (var bb = 0; bb < p; bb++) {
        var h = 0;
        for (var kk = 0; kk < p; kk++) h += Rinv[a][kk] * Rinv[bb][kk];
        cov[a][bb] = sigma2 * h / (scale[a] * scale[bb]);
      }
    }
    var tcrit = tQuantile(0.975, df);
    for (var e = 0; e < p; e++) {
      se[e] = Math.sqrt(Math.max(cov[e][e], 0));
      tstat[e] = se[e] > 0 ? beta[e] / se[e] : NaN;
      pval[e] = tTwoSidedP(tstat[e], df);
      ciLo[e] = beta[e] - tcrit * se[e];
      ciHi[e] = beta[e] + tcrit * se[e];
    }
    var r2 = sst > 0 ? 1 - sse / sst : 1;
    var adjR2 = 1 - (1 - r2) * (n - 1) / df;
    return {
      n: n, p: p, df: df, coefficients: beta, se: se, t: tstat, p: pval,
      ciLow: ciLo, ciHigh: ciHi, r2: r2, adjR2: adjR2, sse: sse, sigma: Math.sqrt(sigma2), cov: cov
    };
  }

  /* ---------- 高层面板构建 ---------- */
  function extractColumn(parsed, name) {
    var idx = parsed.columns.indexOf(name);
    if (idx < 0) return null;
    return parsed.rows.map(function (r) { return r[idx]; });
  }
  function computeOutlierFlags(yValues, threshold) {
    var vals = yValues.map(toNumber);
    var present = vals.filter(function (v) { return v !== null; });
    var m = present.length ? mean(present) : NaN;
    var sd = present.length > 1 ? sampleSD(present) : NaN;
    var flags = vals.map(function (v) { return v !== null && sd > 0 && Math.abs((v - m) / sd) > threshold; });
    var removed = flags.filter(Boolean).length;
    return { mean: m, sd: sd, threshold: threshold, flags: flags, removed: removed, n: present.length };
  }
  function specKey(mask, outlier) { return mask + '|' + outlier; }
  function buildDimensions(specs, covNames, hasOutlier) {
    var dims = [];
    function rate(list) {
      var sig = list.filter(function (s) { return s.sig; }).length;
      return { n: list.length, sig: sig, rate: list.length ? sig / list.length : 0 };
    }
    covNames.forEach(function (name, j) {
      var withC = specs.filter(function (s) { return (s.mask & (1 << j)) !== 0; });
      var withoutC = specs.filter(function (s) { return (s.mask & (1 << j)) === 0; });
      var a = rate(withC), b = rate(withoutC);
      dims.push({
        key: 'cov:' + name, kind: 'covariate', name: name, title: '是否控制「' + name + '」',
        withLabel: '控制', withoutLabel: '不控制', withN: a.n, withSig: a.sig, withRate: a.rate,
        withoutN: b.n, withoutSig: b.sig, withoutRate: b.rate, gap: Math.abs(a.rate - b.rate)
      });
    });
    if (hasOutlier) {
      var withT = specs.filter(function (s) { return s.outlier === 'trim3'; });
      var noT = specs.filter(function (s) { return s.outlier === 'all'; });
      var c = rate(withT), d = rate(noT);
      dims.push({
        key: 'outlier', kind: 'outlier', name: '异常值处理', title: '是否剔除 |z| > 3 的异常值',
        withLabel: '剔除', withoutLabel: '不剔除', withN: c.n, withSig: c.sig, withRate: c.rate,
        withoutN: d.n, withoutSig: d.sig, withoutRate: d.rate, gap: Math.abs(c.rate - d.rate)
      });
    }
    dims.sort(function (a, b) { return b.gap - a.gap; });
    return dims;
  }
  function buildFlips(specs, covNames, hasOutlier) {
    var byKey = new Map();
    specs.forEach(function (s) { byKey.set(specKey(s.mask, s.outlier), s); });
    var flips = [];
    function pair(a, b, kind, name) {
      if (!a || !b || a.sig === b.sig) return;
      flips.push({
        kind: kind, name: name, base: a, compare: b,
        deltaEffect: b.effect - a.effect, absDeltaEffect: Math.abs(b.effect - a.effect),
        gained: b.sig && !a.sig
      });
    }
    covNames.forEach(function (name, j) {
      specs.forEach(function (s) {
        if (s.mask & (1 << j)) return;
        pair(s, byKey.get(specKey(s.mask | (1 << j), s.outlier)), 'covariate', name);
      });
    });
    if (hasOutlier) {
      specs.forEach(function (s) {
        if (s.outlier !== 'all') return;
        pair(s, byKey.get(specKey(s.mask, 'trim3')), 'outlier', '异常值处理');
      });
    }
    flips.sort(function (a, b) { return b.absDeltaEffect - a.absDeltaEffect; });
    return flips;
  }
  function buildVerdict(specs, dims) {
    var N = specs.length;
    var posSig = specs.filter(function (s) { return s.sig && s.effect > 0; }).length;
    var negSig = specs.filter(function (s) { return s.sig && s.effect < 0; }).length;
    var sigCount = posSig + negSig;
    var med = median(specs.map(function (s) { return s.effect; }));
    var majoritySign = med >= 0 ? 1 : -1;
    var sameDirSig = majoritySign > 0 ? posSig : negSig;
    var oppSig = sigCount - sameDirSig;
    var rate = N ? sigCount / N : 0;
    var oppositeSign = specs.filter(function (s) { return (majoritySign > 0 ? s.effect < 0 : s.effect > 0); }).length;
    var level, label, headline, sentence;
    var pct = (x) => (x * 100).toFixed(1) + '%';
    if (!N) {
      level = 'none'; label = '无法体检'; headline = '没有可用的模型。';
      sentence = '请检查变量选择，或减少协变量后重试。';
    } else if (sigCount === 0) {
      level = 'null'; label = '全不显著'; headline = '所有合理分析，都没有显著结果。';
      sentence = '在 ' + N + ' 个合理分析中，没有 1 个达到 p < .05。但这不等于证明“没有效应”，也可能只是样本量不够。';
    } else if (oppSig > 0) {
      level = 'unstable'; label = '不稳'; headline = '换个合理做法，结论连方向都会翻。';
      sentence = '在 ' + N + ' 个合理分析中，' + sameDirSig + ' 个同向显著（' + pct(sameDirSig / N) + '），' + (N - sigCount) + ' 个不显著，还有 ' + oppSig + ' 个显著为反向。';
    } else if (rate >= 0.9) {
      level = 'stable'; label = '稳'; headline = '换个做法，结论仍然站得住。';
      sentence = '在 ' + N + ' 个合理分析中，' + sigCount + ' 个显著（' + pct(rate) + '），全部同向，没有反向显著。';
    } else if (rate >= 0.75) {
      level = 'fairly'; label = '大体稳'; headline = '多数做法支持，但不是全部。';
      sentence = '在 ' + N + ' 个合理分析中，' + sigCount + ' 个显著（' + pct(rate) + '），全部同向，' + (N - sigCount) + ' 个不显著；没有反向显著。';
    } else {
      level = 'unstable'; label = '不稳'; headline = '换个合理做法，结论就变了。';
      sentence = '在 ' + N + ' 个合理分析中，' + sigCount + ' 个显著（' + pct(rate) + '），' + (N - sigCount) + ' 个不显著；没有反向显著。';
    }
    return {
      level: level, label: label, headline: headline, sentence: sentence,
      nSpecs: N, sigCount: sigCount, nonSigCount: N - sigCount, posSigCount: posSig, negSigCount: negSig,
      sameDirectionSignificant: sameDirSig, oppositeSignificant: oppSig,
      oppositeSignCount: oppositeSign, sigRate: rate, majoritySign: majoritySign, medianEffect: med,
      rules: '同向显著占全部有效方案 ≥ 90% → 稳；≥ 75% → 大体稳；其余（仍存在显著）→ 不稳；出现反向显著 → 不稳；全部不显著 → 全不显著。p < .05 为双侧。'
    };
  }

  /* ---------- 穷举 + OLS ---------- */
  function runMultiverse(parsed, config) {
    config = config || {};
    if (!parsed || !parsed.columns || !parsed.rows) throw new Error('没有可分析的数据');
    var columns = parsed.columns;
    var outcome = config.outcome, group = config.group;
    if (columns.indexOf(outcome) < 0) throw new Error('找不到结局列');
    if (columns.indexOf(group) < 0) throw new Error('找不到分组列');
    if (outcome === group) throw new Error('结局与分组不能是同一列');
    var outlierPolicies = (config.outliers || ['all', 'trim3']).filter(function (p) { return p === 'all' || p === 'trim3'; });
    if (!outlierPolicies.length) throw new Error('至少选择一种异常值处理方式');
    var covNames = (config.covariates || []).filter(function (n, i, arr) { return columns.indexOf(n) >= 0 && n !== outcome && n !== group && arr.indexOf(n) === i; });
    if (covNames.length > MAX_COVARIATES) throw new Error('协变量最多 ' + MAX_COVARIATES + ' 个');
    var outcomeValsRaw = extractColumn(parsed, outcome);
    var yNum = outcomeValsRaw.map(toNumber);
    var outcomeMeta = analyzeColumns(parsed).filter(function (m) { return m.name === outcome; })[0];
    if (!outcomeMeta || outcomeMeta.kind !== 'numeric') throw new Error('“' + outcome + '”不是数值列');
    var groupVals = extractColumn(parsed, group);
    var levels = binaryLevels(groupVals);
    if (levels.length !== 2) throw new Error('分组列“' + group + '”必须恰好有 2 个非空组别（现在 ' + levels.length + ' 个）');
    var groupA = config.groupA && levels.indexOf(config.groupA) >= 0 ? config.groupA : levels[0];
    var groupB = groupA === levels[0] ? levels[1] : levels[0];
    var covVals = covNames.map(function (n) { return extractColumn(parsed, n).map(toNumber); });
    var outInfo = computeOutlierFlags(outcomeValsRaw, Z_THRESHOLD);
    var k = covNames.length;
    var maskCount = 1 << k;
    var totalEnumerated = maskCount * outlierPolicies.length;
    var specs = [], skipped = [];
    for (var oi = 0; oi < outlierPolicies.length; oi++) {
      var policy = outlierPolicies[oi];
      for (var mask = 0; mask < maskCount; mask++) {
        var ids = [], ys = [], gs = [], xs = [];
        var nA = 0, nB = 0, removedOut = 0;
        for (var r = 0; r < parsed.rows.length; r++) {
          var y = yNum[r];
          if (y === null) continue;
          var gv = groupVals[r];
          if (isMissing(gv)) continue;
          var gsVal = String(gv).trim();
          if (gsVal !== groupA && gsVal !== groupB) continue;
          var complete = true;
          for (var j = 0; j < k; j++) if ((mask & (1 << j)) && covVals[j][r] === null) { complete = false; break; }
          if (!complete) continue;
          if (policy === 'trim3' && outInfo.flags[r]) { removedOut++; continue; }
          ids.push(r); ys.push(y); gs.push(gsVal === groupA ? 1 : 0);
          var rowX = [1, gsVal === groupA ? 1 : 0];
          for (var j2 = 0; j2 < k; j2++) if (mask & (1 << j2)) rowX.push(covVals[j2][r]);
          xs.push(rowX);
          if (gsVal === groupA) nA++; else nB++;
        }
        var n = ys.length;
        var usedCovs = covNames.filter(function (_, idx) { return (mask & (1 << idx)) !== 0; });
        var pCount = 2 + usedCovs.length;
        function skip(reason, msg) { skipped.push({ mask: mask, outlier: policy, covariates: usedCovs, n: n, reason: reason, message: msg }); }
        if (n < MIN_N) { skip('small-n', '有效样本不足 ' + MIN_N + '（当前 ' + n + '）'); continue; }
        if (nA < 2 || nB < 2) { skip('small-group', '某一组有效样本不足 2 人'); continue; }
        if (n - pCount < 2) { skip('no-df', '残差自由度不足 2'); continue; }
        var fit;
        try { fit = ols(ys, xs); } catch (err) { skip('collinear', err.message || '共线'); continue; }
        if (!fit || !fit.coefficients.every(Number.isFinite) || !fit.p.every(Number.isFinite)) { skip('nonfinite', '计算结果非有限'); continue; }
        var effect = fit.coefficients[1], se = fit.se[1], t = fit.t[1], p = fit.p[1];
        var sig = p < ALPHA;
        var dir = effect > 0 ? 'positive' : effect < 0 ? 'negative' : 'zero';
        specs.push({
          id: 0, mask: mask, outlier: policy, covariates: usedCovs,
          n: n, nA: nA, nB: nB, removedOutliers: removedOut,
          effect: effect, se: se, t: t, p: p, ciLow: fit.ciLow[1], ciHigh: fit.ciHigh[1],
          df: fit.df, r2: fit.r2, adjR2: fit.adjR2, sigma: fit.sigma,
          sig: sig, direction: dir, majorityDirection: effect > 0 ? 'positive' : effect < 0 ? 'negative' : 'zero',
          terms: [
            { name: '截距', coef: fit.coefficients[0], se: fit.se[0], t: fit.t[0], p: fit.p[0] },
            { name: group + '（' + groupA + ' vs ' + groupB + '）', coef: effect, se: se, t: t, p: p }
          ].concat(usedCovs.map(function (nm, idx) {
            var pos = 2 + idx;
            return { name: nm, coef: fit.coefficients[pos], se: fit.se[pos], t: fit.t[pos], p: fit.p[pos] };
          }))
        });
      }
    }
    specs.sort(function (a, b) { return b.effect - a.effect; });
    specs.forEach(function (s, i) { s.rank = i; s.id = i + 1; });
    var hasOutlier = outlierPolicies.indexOf('all') >= 0 && outlierPolicies.indexOf('trim3') >= 0;
    var dims = buildDimensions(specs, covNames, hasOutlier);
    var allFlips = buildFlips(specs, covNames, hasOutlier);
    var flips = allFlips.slice(0, 6);
    var flipsTotal = allFlips.length;
    var verdict = buildVerdict(specs, dims);
    var skippedByReason = {};
    skipped.forEach(function (s) { skippedByReason[s.reason] = (skippedByReason[s.reason] || 0) + 1; });
    var nVals = specs.map(function (s) { return s.n; });
    var sampleSummary = outlierPolicies.map(function (pol) {
      var list = specs.filter(function (s) { return s.outlier === pol; });
      var ns = list.map(function (s) { return s.n; });
      var sig = list.filter(function (s) { return s.sig; }).length;
      return {
        key: pol, label: pol === 'all' ? '保留全部观测' : '剔除 |z| > 3',
        specs: list.length, nMin: ns.length ? Math.min.apply(null, ns) : null,
        nMax: ns.length ? Math.max.apply(null, ns) : null,
        medianN: ns.length ? median(ns) : null, sigCount: sig,
        sigRate: list.length ? sig / list.length : 0,
        removed: pol === 'trim3' ? outInfo.removed : 0
      };
    });
    var covCountSummary = [];
    for (var q = 0; q <= k; q++) {
      var listQ = specs.filter(function (s) { return s.covariates.length === q; });
      if (!listQ.length) continue;
      var nsq = listQ.map(function (s) { return s.n; });
      var sigq = listQ.filter(function (s) { return s.sig; }).length;
      covCountSummary.push({
        covCount: q, specs: listQ.length, nMin: Math.min.apply(null, nsq), nMax: Math.max.apply(null, nsq),
        sigCount: sigq, sigRate: sigq / listQ.length
      });
    }
    return {
      createdAt: new Date().toISOString(), alpha: ALPHA, zThreshold: Z_THRESHOLD,
      outcome: outcome, group: group, groupA: groupA, groupB: groupB,
      covariates: covNames, outlierPolicies: outlierPolicies, hasOutlier: hasOutlier,
      totalEnumerated: totalEnumerated, validCount: specs.length, skippedCount: skipped.length,
      skippedByReason: skippedByReason, skipped: skipped,
      outlierInfo: { mean: outInfo.mean, sd: outInfo.sd, threshold: Z_THRESHOLD, removed: outInfo.removed, n: outInfo.n },
      specs: specs, dimensions: dims, flips: flips, flipsTotal: flipsTotal,
      verdict: verdict, sampleSummary: sampleSummary, covCountSummary: covCountSummary,
      sampleN: { min: nVals.length ? Math.min.apply(null, nVals) : null, max: nVals.length ? Math.max.apply(null, nVals) : null },
      directionNote: '效应 = ' + groupA + ' − ' + groupB + '；正数表示「' + groupA + '」的结局更高。',
      expectedTotal: (1 << k) * outlierPolicies.length,
      k: k
    };
  }

  return {
    VERSION: VERSION, ALPHA: ALPHA, Z_THRESHOLD: Z_THRESHOLD, MAX_COVARIATES: MAX_COVARIATES, MIN_N: MIN_N,
    parseCSV: parseCSV, isMissing: isMissing, toNumber: toNumber, analyzeColumns: analyzeColumns,
    binaryLevels: binaryLevels, suggestConfig: suggestConfig,
    mean: mean, sampleSD: sampleSD, median: median,
    lgamma: lgamma, betainc: betainc, tCDF: tCDF, tTwoSidedP: tTwoSidedP, tQuantile: tQuantile,
    ols: ols, computeOutlierFlags: computeOutlierFlags, runMultiverse: runMultiverse
  };
});
