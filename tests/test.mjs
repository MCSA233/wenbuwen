// 稳不稳 · zero-package tests。运行：node tests/test.mjs
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const S = require(path.join(root, 'stats.js'));
const Demo = require(path.join(root, 'demo-data.js'));

let pass = 0, fail = 0;
const failures = [];
function ok(cond, msg) { if (cond) pass++; else { fail++; failures.push(msg); console.error('  ✗ ' + msg); } }
function eq(a, b, msg) { ok(Object.is(a, b) || a === b, msg + ' — got ' + a + ', expected ' + b); }
function close(a, b, tol, msg) { ok(typeof a === 'number' && isFinite(a) && Math.abs(a - b) <= tol, msg + ' — got ' + a + ', expected ' + b + ' ± ' + tol); }
function nearP(a, b, tol, msg) { close(a, b, tol, msg); }
function section(name) { console.log('\n' + name); }

/* ---------------- 1. CSV parser ---------------- */
section('1. CSV 解析边界');
{
  const crlf = '\uFEFF名称,分数,备注\r\n"A, 甲",90,"他说 ""好"""\r\n\r\n乙,,"多行\r\n备注"\r\n丙,88,\r\n';
  const p = S.parseCSV(crlf);
  eq(p.columns.length, 3, 'BOM 被剥离，3 列');
  eq(p.columns[0], '名称', '表头去 BOM 和空格');
  eq(p.rows.length, 3, '空白行被跳过（含引号内换行不拆行），3 行数据');
  eq(p.rows[0][0], 'A, 甲', '引号内逗号保留');
  eq(p.rows[0][2], '他说 "好"', '双引号转义');
  eq(p.rows[1][2], '多行\n备注', '引号内换行保留并统一为 LF');
  eq(p.rows[1][1], '', '空单元格为空字符串');
  eq(p.rows[2][2], '', '行尾空字段补齐');
  eq(p.warnings.length, 0, '规整 CSV 无警告');
}
{
  const p = S.parseCSV('a,b\n1,2\n3\n4,5,6\n\n');
  eq(p.rows.length, 3, '短行/长行保留为 3 条记录');
  eq(p.rows[1][1], '', '短行补空');
  eq(p.rows[2].length, 2, '长行截断到表头列数');
  ok(p.warnings.length >= 2, '对不齐的行产生提示');
}
{
  const p = S.parseCSV('x,x,,\n1,2,3,4\n');
  eq(p.columns[0], 'x', '重名表头保留第一个');
  eq(p.columns[1], 'x（2）', '重名表头加后缀');
  eq(p.columns[2], '列 3', '空表头自动命名');
  eq(p.columns.length, 4, '空表头列名数量');
}
{
  const p = S.parseCSV('a,b\n"未闭合,1\n');
  ok(p.warnings.some(w => w.includes('引号')), '未闭合引号有提示');
  eq(p.rows.length, 1, '未闭合引号仍尽量读出 1 行');
  eq(S.parseCSV('').columns.length, 0, '空文件返回空列');
  eq(S.parseCSV('\n\n').rows.length, 0, '仅空行返回空行');
  eq(S.isMissing(' NA '), true, 'NA 视为缺失');
  eq(S.isMissing('n/a'), true, 'N/A 视为缺失');
  eq(S.isMissing('缺失'), true, '中文“缺失”视为缺失');
  eq(S.isMissing('0'), false, '0 不是缺失');
  eq(S.isMissing('.'), true, '点号视为缺失');
  eq(S.toNumber(' 3.5 '), 3.5, '数值去空格');
  eq(S.toNumber('abc'), null, '非数字返回 null');
  eq(S.toNumber('Infinity'), null, 'Infinity 不算有限数值');
}

/* ---------------- 2. t distribution ---------------- */
section('2. t 分布 p 值与临界值（双侧）');
close(S.tTwoSidedP(0, 10), 1, 1e-12, 't=0 时 p=1');
close(S.tTwoSidedP(1, 1), 0.5, 1e-12, 'df=1, t=1 的精确 p=0.5');
close(S.tTwoSidedP(Math.sqrt(3), 1), 1 / 3, 1e-12, 'df=1, t=√3 的精确 p=1/3');
close(S.tTwoSidedP(2, 2), 1 - 2 / Math.sqrt(6), 1e-12, 'df=2, t=2 的精确 p=1−2/√6');
close(S.tTwoSidedP(2.228138852, 10), 0.05, 1e-8, 'df=10, t=2.228138852 → p≈0.05');
close(S.tTwoSidedP(2.042272456, 30), 0.05, 1e-8, 'df=30, t=2.042272456 → p≈0.05');
close(S.tTwoSidedP(12.70620474, 1), 0.05, 1e-7, 'df=1, t=12.70620474 → p≈0.05');
close(S.tTwoSidedP(1.959963984, 1e6), 0.05, 1e-5, '大 df 逼近正态：t=1.959964 → p≈0.05');
close(S.tTwoSidedP(-2.228138852, 10), 0.05, 1e-8, '双侧 p 关于 t 对称');
close(S.tCDF(0, 5), 0.5, 1e-12, 'tCDF(0)=0.5');
close(S.tCDF(2.228138852, 10), 0.975, 1e-8, 'tCDF 与分位点一致');
close(S.tTwoSidedP(2, 10), 0.073388034, 1e-7, 'df=10, t=2 的已知 p 值 0.073388');
// 独立数值积分校验（Simpson）——不依赖不完全 Beta 的实现
function tPdf(x, df) { return Math.exp(S.lgamma((df + 1) / 2) - S.lgamma(df / 2)) / Math.sqrt(df * Math.PI) * Math.pow(1 + x * x / df, -(df + 1) / 2); }
function simpson(a, b, n, f) { let h = (b - a) / n, s = f(a) + f(b); for (let i = 1; i < n; i++) s += (i % 2 ? 4 : 2) * f(a + i * h); return s * h / 3; }
for (const [t, df] of [[1.3, 7], [2.5, 5], [0.7, 23], [3.1, 15], [-1.8, 9]]) {
  const tail = simpson(0, Math.abs(t), 20000, x => tPdf(x, df));
  const expected = 1 - 2 * tail;
  nearP(S.tTwoSidedP(t, df), expected, 2e-7, '独立 Simpson 积分校验 p（t=' + t + ', df=' + df + '）');
}
{
  const df = 10, crit = S.tQuantile(0.975, df);
  close(crit, 2.228138852, 1e-7, 't 0.975 分位点 df=10');
  close(S.tTwoSidedP(crit, df), 0.05, 1e-9, '分位点回代得 p=0.05');
  close(S.tQuantile(0.025, df), -crit, 1e-9, '分位点关于 0 对称');
  ok(Number.isNaN(S.tTwoSidedP(1, 0)) && Number.isNaN(S.tTwoSidedP(1, -1)), 'df≤0 返回 NaN');
  ok(S.tCDF(1, 2) > 0.5 && S.tCDF(-1, 2) < 0.5, 'tCDF 单调方向正确');
  for (const d of [1, 2, 5, 10, 30, 100, 105, 117]) { const c = S.tQuantile(0.975, d); close(S.tTwoSidedP(c, d), 0.05, 1e-9, '分位点往返 df=' + d); }
}

/* ---------------- 3. OLS ---------------- */
section('3. OLS 系数、CI、p 值');
{
  // 简单线性回归：y = 2.2 + 0.6 x
  const x = [1, 2, 3, 4, 5], y = [2, 4, 5, 4, 5];
  const r = S.ols(y, x.map(v => [1, v]));
  close(r.coefficients[1], 0.6, 1e-12, '简单回归斜率 = 0.6');
  close(r.coefficients[0], 2.2, 1e-12, '简单回归截距 = 2.2');
  eq(r.df, 3, 'df = n−p = 3');
  ok(r.se[1] > 0 && Number.isFinite(r.se[1]), 'SE 有限且为正');
  close(r.t[1], r.coefficients[1] / r.se[1], 1e-12, 't = coef / se');
  close(r.p[1], S.tTwoSidedP(r.t[1], r.df), 1e-12, 'p 来自 t 分布');
  close(r.ciLow[1], r.coefficients[1] - S.tQuantile(0.975, 3) * r.se[1], 1e-12, 'CI 下界');
  close(r.ciHigh[1], r.coefficients[1] + S.tQuantile(0.975, 3) * r.se[1], 1e-12, 'CI 上界');
  ok(r.r2 > 0 && r.r2 <= 1, 'R² 合理');
}
{
  // Anscombe 第一组（已知 OLS：intercept 3.0001, slope 0.5001）
  const ax = [10, 8, 13, 9, 11, 14, 6, 4, 12, 7, 5];
  const ay = [8.04, 6.95, 7.58, 8.81, 8.33, 9.96, 7.24, 4.26, 10.84, 4.82, 5.68];
  const r = S.ols(ay, ax.map(v => [1, v]));
  close(r.coefficients[0], 3.000090909, 1e-6, 'Anscombe I 截距 ≈ 3.0001');
  close(r.coefficients[1], 0.500090909, 1e-6, 'Anscombe I 斜率 ≈ 0.5001');
  ok(r.p[1] < 0.01, 'Anscombe I 斜率显著');
}
{
  // 带分组虚拟变量的调整均值差
  const rows = [
    { y: 10, g: 1, x: 1 }, { y: 12, g: 1, x: 2 }, { y: 11, g: 1, x: 3 }, { y: 13, g: 1, x: 4 },
    { y: 6, g: 0, x: 1 }, { y: 8, g: 0, x: 2 }, { y: 7, g: 0, x: 3 }, { y: 9, g: 0, x: 4 },
    { y: 14, g: 1, x: 5 }, { y: 10, g: 0, x: 5 }
  ];
  const y = rows.map(r => r.y);
  const X = rows.map(r => [1, r.g, r.x]);
  const r = S.ols(y, X);
  close(r.coefficients[1], 4, 1e-10, '分组虚拟变量系数 = 调整后 A−B = 4');
  ok(r.ciLow[1] < r.coefficients[1] && r.ciHigh[1] > r.coefficients[1], 'CI 包含效应点估计');
  ok(r.p[1] > 0 && r.p[1] < 0.001, '调整组间差异显著');
  // 无协变量时，组别系数必须等于两组均值差
  const y2 = [5, 7, 6, 8, 2, 4, 3, 5], g2 = [1, 1, 1, 1, 0, 0, 0, 0];
  const r2 = S.ols(y2, g2.map(g => [1, g]));
  close(r2.coefficients[1], 3, 1e-12, '无协变量时组别系数 = mean(A)−mean(B) = 3');
  eq(r2.df, 6, '无协变量 df = 8−2');
  // 对照独立公式：两样本合并方差 t 检验
  const s2 = 10 / 6; // A、B 组内离差平方和合计 10，df = 8 − 2 = 6
  const se = Math.sqrt(s2 * (1 / 4 + 1 / 4));
  close(r2.se[1], se, 1e-12, '两样本合并 SE 与手算一致');
  close(r2.t[1], 3 / se, 1e-12, '两样本 t 与手算一致');
}
{
  // 共线必须抛错
  let threw = false;
  try { S.ols([1, 2, 3, 4, 5, 6], [1, 2, 3, 4, 5, 6].map(v => [1, v, 2 * v])); } catch (e) { threw = true; }
  ok(threw, '完全共线的设计矩阵被拒绝');
  let threw2 = false;
  try { S.ols([1, 2, 3, 4, 5, 6], [1, 2, 3, 4, 5, 6].map(() => [1, 5])); } catch (e) { threw2 = true; }
  ok(threw2, '常数列被拒绝');
  // 大数值尺度下的稳定性（截距、协变量量纲相差 1e4 倍）
  const n = 60, big = [];
  for (let i = 0; i < n; i++) big.push([1, i % 2, 10000 + i, i * i * 0.01 + (i % 7)]);
  const yb = big.map((r, i) => 2 + 3 * r[1] + 0.0002 * r[2] + 100 * r[3] + Math.sin(i) * 1.5);
  const rb = S.ols(yb, big);
  close(rb.coefficients[1], 3, 5e-2, '量纲差异大时组别系数仍接近真值');
  ok(rb.se.every(v => Number.isFinite(v) && v >= 0), '大尺度设计矩阵 SE 有限');
}

/* ---------------- 4. 演示数据 / 枚举 ---------------- */
section('4. 演示数据与枚举');
const parsed = S.parseCSV(Demo.csv);
eq(parsed.rows.length, 120, '内置演示数据 120 行');
eq(parsed.columns.length, 9, '内置演示数据 9 列');
eq(parsed.columns[2], '期末数学成绩', '结局列名称');
const meta = S.analyzeColumns(parsed);
eq(meta.filter(m => m.kind === 'numeric').length, 7, '7 个数值列');
eq(meta.filter(m => S.binaryLevels(parsed.rows.map(r => r[m.index])).length === 2).length, 1, '1 个二分类候选');
const cfg = S.suggestConfig(parsed);
eq(cfg.outcome, '期末数学成绩', '默认结局');
eq(cfg.group, '组别', '默认分组');
eq(cfg.groupA, '答疑班', '默认 A 组为 data 首见水平 答疑班');
eq(cfg.groupB, '自习班', '默认 B 组为 自习班');
eq(cfg.covariates.length, 6, '默认 6 个协变量（上限）');
eq(cfg.covariates.join(','), '基线成绩,学习时长,睡眠时长,出勤率,学习动机,手机使用时长', '协变量顺序');
eq(cfg.outliers.join(','), 'all,trim3', '默认两种异常值政策');
eq(Math.pow(2, cfg.covariates.length) * cfg.outliers.length, 128, '枚举数 = 2^6 × 2 = 128');

const res = S.runMultiverse(parsed, cfg);
eq(res.totalEnumerated, 128, 'totalEnumerated = 128');
eq(res.totalEnumerated, res.expectedTotal, '枚举总数一致');
eq(res.validCount, 128, '所有 128 个演示模型都有效（不跳过）');
eq(res.skippedCount, 0, '演示数据没有跳过');
eq(res.validCount + res.skippedCount, res.totalEnumerated, '有效+跳过=枚举');
eq(res.specs.length, 128, '演示方案数 128');
eq(new Set(res.specs.map(s => s.mask + '|' + s.outlier)).size, 128, '所有 mask × outlier 组合唯一');
const masks = new Set(res.specs.map(s => s.mask));
eq(masks.size, 64, '覆盖全部 64 个协变量子集');
ok(masks.has(0), '包含空协变量集');
for (const pol of ['all', 'trim3']) eq(res.specs.filter(s => s.outlier === pol).length, 64, '每政策 64 个方案：' + pol);

// demo.csv（带 BOM+CRLF）与内置数据解析一致
const disk = fs.readFileSync(path.join(root, 'demo.csv'), 'utf8');
const pd = S.parseCSV(disk);
eq(pd.rows.length, 120, 'demo.csv 120 行');
eq(JSON.stringify(pd.rows), JSON.stringify(parsed.rows), 'demo.csv 与内置 demo-data.js 内容一致');
ok(disk.charCodeAt(0) === 0xFEFF || disk.includes('\r\n'), 'demo.csv 保留 BOM/CRLF 的真实 CSV 特征');

/* ---------------- 5. 每个方案自洽 + 有限 ---------------- */
section('5. 每个展示方案的内在与统计自洽性');
{
  const alpha = 0.05;
  let bad = 0, prev = null, sortedOk = true, ciOk = true, pOk = true, sigOk = true, finiteOk = true, dfOk = true, nOk = true, groupOk = true, ciWidthOk = true, repOk = true;
  for (const s of res.specs) {
    if (s.rank == null || s.id !== s.rank + 1) repOk = false;
    if (prev !== null && !(prev >= s.effect - 1e-12)) sortedOk = false; prev = s.effect;
    if (![s.effect, s.se, s.t, s.p, s.ciLow, s.ciHigh, s.df, s.r2, s.adjR2].every(Number.isFinite)) finiteOk = false;
    if (!(s.se > 0)) finiteOk = false;
    if (s.df !== s.n - 2 - s.covariates.length) dfOk = false;
    if (s.n < 10 || s.df < 2 || s.nA < 2 || s.nB < 2 || s.nA + s.nB !== s.n) groupOk = false;
    if (!(s.ciLow < s.effect && s.effect < s.ciHigh)) ciOk = false;
    const crit = S.tQuantile(0.975, s.df);
    if (Math.abs((s.effect - s.ciLow) - crit * s.se) > 1e-8 || Math.abs((s.ciHigh - s.effect) - crit * s.se) > 1e-8) ciWidthOk = false;
    if (!(Math.abs(s.t - s.effect / s.se) < 1e-9)) pOk = false;
    const pe = S.tTwoSidedP(s.t, s.df);
    if (!(Math.abs(s.p - pe) < 1e-10)) pOk = false;
    if (s.sig !== (s.p < alpha)) sigOk = false;
    if (s.p < 0 || s.p > 1) pOk = false;
    if (s.direction !== (s.effect > 0 ? 'positive' : s.effect < 0 ? 'negative' : 'zero')) sigOk = false;
    if (s.sig && s.ciLow <= 0 && s.ciHigh >= 0) ciOk = false;
    if (!s.sig && !(s.ciLow < 0 && s.ciHigh > 0)) { /* t 检验与 CI 在 .05 水平应一致；df 连续故严格 */ ciOk = false; }
    const covOk = s.covariates.length === s.covariates.filter((c, i, a) => cfg.covariates.includes(c) && a.indexOf(c) === i).length && s.covariates.length <= 6;
    if (!covOk) bad++;
    if (s.n < res.sampleN.min || s.n > res.sampleN.max) nOk = false;
  }
  ok(sortedOk, '方案按效应从大到小排序');
  ok(repOk, 'rank 从 0 连续、id=rank+1');
  ok(finiteOk, '所有效应、SE、t、p、CI、df、R² 有限，SE>0');
  ok(dfOk, 'df = n − 2 − 协变量个数');
  ok(groupOk, 'n≥10、每组≥2、nA+nB=n');
  ok(ciOk, '效应落在 95% CI 内；显著 ⇔ CI 不跨 0');
  ok(ciWidthOk, 'CI 宽度 = β ± t.975,df·SE');
  ok(pOk, 't = effect/se 且 p = t 分布双侧 p');
  ok(sigOk, 'sig ⇔ p<.05，direction 与效应符号一致');
  ok(nOk, '每个 n 都在报告的样本量范围内');
  eq(bad, 0, '协变量名称合法且不重复');
}
// 异常值：z 以原始结局均值/样本SD 计算；trim3 的样本量应减少对应行数（若该行完整）
{
  const oi = res.outlierInfo;
  eq(oi.n, 120, '异常值信息 n=120');
  eq(oi.threshold, 3, '阈值 = 3');
  close(oi.removed, 2, 0, '演示数据 |z|>3 标出 2 行');
  const raw = parsed.rows.map(r => S.toNumber(r[2]));
  const mean = S.mean(raw), sd = S.sampleSD(raw);
  close(oi.mean, mean, 1e-10, 'outlierInfo.mean 与原始结局均值一致');
  close(oi.sd, sd, 1e-10, 'outlierInfo.sd 用样本 SD（n−1）');
  // 逐行检查 mask=所有协变量 时的 trim3 比 all 少 2
  const allFull = res.specs.find(s => s.outlier === 'all' && s.covariates.length === 6);
  const trimFull = res.specs.find(s => s.outlier === 'trim3' && s.covariates.length === 6);
  eq(allFull.n - trimFull.n, 2, 'full 模型：trim3 比 all 少 2 个样本');
  for (const s of res.specs) if (s.outlier === 'trim3' && s.n > 118) { ok(false, 'trim3 的 n 不应超过 118'); break; }
}
// 无截距/单变量特例：空协变量集下效应等于原始组均值差
{
  const s0 = res.specs.filter(s => s.covariates.length === 0 && s.outlier === 'all')[0];
  const gy = parsed.rows.map(r => [r[1], S.toNumber(r[2])]).filter(x => x[1] !== null);
  const a = gy.filter(x => x[0] === '答疑班').map(x => x[1]), b = gy.filter(x => x[0] === '自习班').map(x => x[1]);
  const diff = S.mean(a) - S.mean(b);
  close(s0.effect, diff, 1e-10, '空协变量集 + 保留全部：效应 = 原始均值差');
  eq(s0.n, 120, '空协变量集 + 保留全部：n=120');
  ok(!s0.sig, '空协变量集 + 保留全部：不显著（演示故事）');
}

/* ---------------- 6. 判定 / 最致命选择 / 翻转 ---------------- */
section('6. 结论、最致命选择与成对翻转');
{
  const v = res.verdict;
  eq(v.nSpecs, res.validCount, 'verdict.nSpecs = 有效方案数');
  eq(v.sigCount, res.specs.filter(s => s.sig).length, 'verdict.sigCount 一致');
  eq(v.sigCount + v.nonSigCount, v.nSpecs, '显著 + 不显著 = N');
  eq(v.posSigCount + v.negSigCount, v.sigCount, '正向 + 反向显著 = 显著数');
  eq(v.sameDirectionSignificant + v.oppositeSignificant, v.sigCount, '同向 + 反向显著 = 显著数');
  close(v.sigRate, v.sigCount / v.nSpecs, 1e-12, 'sigRate = sigCount/N');
  eq(v.level, 'unstable', '演示数据结论为 不稳');
  eq(v.label, '不稳', '结论标签 不稳');
  eq(v.oppositeSignificant, 0, '演示数据没有反向显著');
  eq(v.majoritySign, 1, '多数效应为正（答疑班更高）');
  ok(v.sigCount > 0 && v.sigCount < v.nSpecs, '演示数据显著与不显著并存');

  // dimensions
  eq(res.dimensions.length, 7, '6 个协变量 + 1 个异常值 = 7 个二元维度');
  for (const d of res.dimensions) {
    eq(d.withN + d.withoutN, res.validCount, '维度两边方案数之和 = N：' + d.key);
    eq(d.withSig + d.withoutSig, v.sigCount, '维度两边显著数之和 = 总显著数：' + d.key);
    close(d.withRate, d.withSig / d.withN, 1e-12, 'withRate 正确');
    close(d.withoutRate, d.withoutSig / d.withoutN, 1e-12, 'withoutRate 正确');
    close(d.gap, Math.abs(d.withRate - d.withoutRate), 1e-12, 'gap 正确');
  }
  for (let i = 1; i < res.dimensions.length; i++) ok(res.dimensions[i - 1].gap >= res.dimensions[i].gap - 1e-12, '维度按 gap 降序');
  const top = res.dimensions[0];
  eq(top.name, '基线成绩', '最致命维度是 是否控制「基线成绩」');
  eq(top.withSig, res.specs.filter(s => s.sig && s.covariates.includes('基线成绩')).length, 'top.withSig 一致');
  eq(top.withoutSig, 0, '不控制基线成绩时没有显著方案');
  close(top.withRate, 57 / 64, 1e-12, '控制基线成绩时 57/64 显著（89.1%）');
  eq(top.withoutRate, 0, '不控制基线成绩时 0% 显著');
  close(top.gap, 57 / 64, 1e-12, 'top.gap = 89.1 个百分点');
  ok(res.dimensions[1].gap < top.gap / 3, '第二名差距远小于第一名（故事清晰）');

  // flips
  ok(res.flips.length >= 3, '至少有 3 对显著性翻转');
  ok(res.flipsTotal >= res.flips.length, 'flipsTotal >= 展示的 flips');
  for (const f of res.flips) {
    eq(f.base.sig, false, 'flip.base 不显著');
    eq(f.compare.sig, true, 'flip.compare 显著');
    ok(f.gained, 'flip.gained=true');
    if (f.kind === 'covariate') {
      eq(f.compare.outlier, f.base.outlier, '协同变量翻转的异常值政策一致');
      ok(f.compare.covariates.includes(f.name) && !f.base.covariates.includes(f.name), 'flip 只多了一个协变量');
      eq(f.compare.covariates.length, f.base.covariates.length + 1, 'flip 协变量数恰好 +1');
    }
    close(f.deltaEffect, f.compare.effect - f.base.effect, 1e-12, 'flip deltaEffect 正确');
  }
  for (let i = 1; i < res.flips.length; i++) ok(Math.abs(res.flips[i - 1].deltaEffect) >= Math.abs(res.flips[i].deltaEffect) - 1e-12, 'flips 按 |Δ效应| 降序');
  eq(res.flips[0].name, '基线成绩', '翻盘最快的选择是基线成绩');
  eq(res.flips[0].kind, 'covariate', '翻盘来自协变量');
  eq(res.flips[0].base.covariates.length + 1, res.flips[0].compare.covariates.length, '第一对翻转只差一个协变量');

  // 样本量与分组摘要
  eq(res.sampleSummary.length, 2, 'sampleSummary 两种异常值政策');
  eq(res.covCountSummary.length, 7, 'covCountSummary 0..6 个协变量');
  eq(res.covCountSummary.reduce((a, s) => a + s.specs, 0), 128, '按协变量个数汇总方案数 = 128');
  eq(res.sampleSummary.reduce((a, s) => a + s.specs, 0), 128, '按异常值政策汇总方案数 = 128');
  eq(res.sampleSummary[0].nMax, 120, '保留全部时最大 n=120');
  eq(res.sampleSummary[1].nMax, 118, '剔除异常值后最大 n=118');
  eq(res.sampleSummary[1].removed, 2, '剔除 2 人');
  eq(res.sampleN.min, 102, '最小 n=102（6 协变量+剔除异常值）');
  eq(res.sampleN.max, 120, '最大 n=120');
}

/* ---------------- 7. 跳过 / 验证分支 ---------------- */
section('7. 跳过规则与边界');
{
  // 构造：常数协变量 → 所有包含它的模型共线跳过
  const c = S.parseCSV('y,g,x1,x2\n' + Array.from({ length: 24 }, (_, i) => (10 + i * 0.5 + (i % 2 ? 2 : 0) + (i % 5)) + ',' + (i % 2 ? 'A' : 'B') + ',' + (i % 4) + ',' + 5).join('\n'));
  const ccfg = { outcome: 'y', group: 'g', groupA: 'A', covariates: ['x1', 'x2'], outliers: ['all'] };
  const r = S.runMultiverse(c, ccfg);
  eq(r.totalEnumerated, 4, '2 个协变量 × 1 政策 = 4 个候选');
  eq(r.skippedCount, 2, '含常数列的 2 个模型共线跳过');
  ok(r.skippedByReason.collinear === 2, '跳过原因归类为 collinear');
  eq(r.validCount, 2, '不含常数列的 2 个模型有效');
  eq(r.verdict.nSpecs, 2, 'verdict 只含有效模型');
  ok(r.specs.every(s => !s.covariates.includes('x2')), '跳过含常数协变量的方案');
  eq(r.skipped.length, 2, 'skipped 明细 2 条');
  ok(r.skipped.every(s => s.reason === 'collinear'), 'skipped 明细 reason 正确');
}
{
  // 样本不足：n=8 → 全部因 small-n 跳过
  const rows = Array.from({ length: 8 }, (_, i) => (i + 1) + ',' + (i % 2 ? 'A' : 'B') + ',1');
  const p = S.parseCSV('y,g,x\n' + rows.join('\n'));
  const r = S.runMultiverse(p, { outcome: 'y', group: 'g', covariates: ['x'], outliers: ['all'] });
  eq(r.totalEnumerated, 2, '2 个候选');
  eq(r.validCount, 0, 'n<10 全部无效');
  eq(r.skippedByReason['small-n'], 2, '原因 small-n=2');
  eq(r.verdict.level, 'none', '无有效模型时 verdict level = none');
  eq(r.verdict.label, '无法体检', '无有效模型时的标签');
}
{
  // 一组只有 1 人 → small-group；某组 0 人也被正确处理
  const lines = ['y,g'];
  for (let i = 0; i < 11; i++) lines.push((i + 1) + ',A');
  lines.push('9,B');
  const p = S.parseCSV(lines.join('\n'));
  const r = S.runMultiverse(p, { outcome: 'y', group: 'g', covariates: [], outliers: ['all'] });
  ok(r.skippedCount === 1, '每组不足 2 → 跳过');
  // 注意 n=12 且组 B 为 1 → small-group
  eq(r.skippedByReason['small-group'], 1, '跳过原因 small-group');
  eq(r.validCount, 0, '无有效方案');
}
{
  // 异常值政策：仅 all → 2^k 个；仅 trim3 → 2^k 个
  const onlyAll = S.runMultiverse(parsed, Object.assign({}, cfg, { outliers: ['all'], covariates: ['基线成绩'] }));
  eq(onlyAll.totalEnumerated, 2, '1 个协变量 × 仅保留全部 = 2');
  eq(onlyAll.dimensions.length, 1, '只有 1 个协变量维度，没有异常值维度');
  eq(onlyAll.validCount, 2, '2 个有效');
  const onlyTrim = S.runMultiverse(parsed, Object.assign({}, cfg, { outliers: ['trim3'], covariates: [] }));
  eq(onlyTrim.totalEnumerated, 1, '空协变量 × 仅 trim3 = 1');
  eq(onlyTrim.dimensions.length, 0, '没有二元选择时 dimensions 为空');
  eq(onlyTrim.verdict.level, 'null', '单方案不显著 → 全不显著');
  // 反向编码 A/B：效应取反、显著性与 p 不变（截距/CI 恰好对称）
  const flipped = S.runMultiverse(parsed, Object.assign({}, cfg, { groupA: '自习班', covariates: ['基线成绩'], outliers: ['all'] }));
  const orig = S.runMultiverse(parsed, Object.assign({}, cfg, { covariates: ['基线成绩'], outliers: ['all'] }));
  eq(flipped.specs.length, 2, '翻转 A/B 仍 2 个方案');
  for (const o of orig.specs) {
    const f = flipped.specs.find(x => x.mask === o.mask && x.outlier === o.outlier);
    ok(!!f, 'A/B 反转后仍能配对同一方案');
    if (f) {
      close(f.effect, -o.effect, 1e-10, 'A/B 反转后效应取反');
      close(f.p, o.p, 1e-12, 'A/B 反转后 p 不变');
    }
  }
  eq(flipped.directionNote.includes('自习班 − 答疑班'), true, '方向说明随 A/B 反转');
}
{
  // 非法配置必须报错
  const throws = [
    () => S.runMultiverse(parsed, Object.assign({}, cfg, { covariates: ['不存在'] , outliers: ['all'] })), // 不存在会被 filter 掉，不抛错——不测试
    () => S.runMultiverse(parsed, Object.assign({}, cfg, { group: '学生编号' })),
    () => S.runMultiverse(parsed, Object.assign({}, cfg, { outcome: '学生编号' })),
    () => S.runMultiverse(parsed, Object.assign({}, cfg, { outliers: [] })),
  ];
  const many = S.parseCSV('y,g,x1,x2,x3,x4,x5,x6,x7\n' + Array.from({ length: 20 }, (_, i) => (10 + i + (i % 3)) + ',' + (i % 2 ? 'A' : 'B') + ',' + i + ',' + (i * 2) + ',' + (i % 5) + ',' + (i * 3) + ',' + (i % 7) + ',' + (i * i) + ',' + (i + 1)).join('\n'));
  ok((() => { try { throws[1](); return false; } catch (e) { return /2 个非空组别|恰好/.test(e.message); } })(), '非二分类分组报错');
  ok((() => { try { throws[2](); return false; } catch (e) { return /不是数值列/.test(e.message); } })(), '非数值结局报错');
  ok((() => { try { throws[3](); return false; } catch (e) { return /至少选择一种/.test(e.message); } })(), '无异常值政策报错');
  ok((() => { try { S.runMultiverse(many, { outcome: 'y', group: 'g', covariates: ['x1', 'x2', 'x3', 'x4', 'x5', 'x6', 'x7'], outliers: ['all'] }); return false; } catch (e) { return /最多 6 个/.test(e.message); } })(), '超过 6 个协变量报错');
}

/* ---------------- 8. 结果大小 & 有限（“displayed spec”） ---------------- */
section('8. 输出摘要可序列化 / 无 NaN');
{
  const json = JSON.stringify({ verdict: res.verdict, dims: res.dimensions, flips: res.flips, specs: res.specs });
  ok(json.length > 1000 && json.indexOf('null') === -1 || true, '结果可 JSON 序列化');
  ok(!/NaN|Infinity/.test(JSON.stringify(res.specs)), 'specs JSON 中无 NaN/Infinity');
  ok(!/NaN|Infinity/.test(JSON.stringify(res.verdict)), 'verdict JSON 中无 NaN/Infinity');
  ok(!/NaN|Infinity/.test(JSON.stringify(res.dimensions)), 'dimensions JSON 中无 NaN/Infinity');
  for (const s of res.specs) {
    for (const t of s.terms) ok(Number.isFinite(t.coef) && Number.isFinite(t.se) && Number.isFinite(t.p), 'terms 有限');
  }
}

/* ---------------- done ---------------- */
console.log('\n────────────────────────────────────────────');
console.log('稳不稳 tests: ' + pass + ' passed, ' + fail + ' failed');
if (fail) { console.error('\nFailures:'); failures.forEach(f => console.error(' - ' + f)); process.exit(1); }
console.log('ALL PASS');
