// 生成模拟演示数据；可复现：node tests/generate-demo.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
function mulberry32(a) { return function () { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const rnd = mulberry32(20261224);
function normal(mu, sd) { let u = 0, v = 0; while (u === 0) u = rnd(); while (v === 0) v = rnd(); return mu + sd * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); }
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const r1 = x => Math.round(x * 10) / 10;
const n = 120;
const groupFlags = Array.from({ length: n }, (_, i) => i < n / 2 ? 1 : 0);
for (let i = n - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [groupFlags[i], groupFlags[j]] = [groupFlags[j], groupFlags[i]]; }
const rows = [];
for (let i = 0; i < n; i++) {
  const g = groupFlags[i]; // 1 答疑班, 0 自习班
  const base = Math.round(clamp(normal(70, 8) - 4.5 * g, 48, 98));
  let study = r1(clamp(normal(10.5, 2.8), 3, 20));
  let sleep = r1(clamp(normal(7.0, 1.0), 4.5, 9.5));
  let attend = Math.round(clamp(normal(88, 8), 62, 100));
  let motive = r1(clamp(normal(6.2, 1.4), 1, 10));
  let phone = r1(clamp(normal(2.8, 1.2), 0.5, 7));
  let y = 0.62 * base + 3.9 * g + 1.6 * study + 0.8 * sleep + 0.08 * attend + 0.7 * motive - 0.9 * phone + normal(0, 4.2);
  let score = Math.round(clamp(y, 30, 100));
  rows.push({ id: 'S' + String(i + 1).padStart(3, '0'), g, base, study, sleep, attend, motive, phone, score });
}
// 两例低分异常值（覆盖完整，便于观察异常值处理的影响）
for (const idx of [7, 84]) { if (!rows[idx].g) { rows[idx].score = 41; } else { rows[idx].score = 39; } }
// 真实的缺失值（不落在异常值行上）
const miss = { study: [3, 41], sleep: [5, 22, 67, 100], attend: [9, 55, 88], motive: [14, 73], phone: [18, 39, 90, 112], base: [60] };
for (const [key, arr] of Object.entries(miss)) for (const i of arr) rows[i][key] = '';
const header = ['学生编号', '组别', '期末数学成绩', '基线成绩', '学习时长', '睡眠时长', '出勤率', '学习动机', '手机使用时长'];
const cell = (row, col) => {
  if (col === '学生编号') return row.id;
  if (col === '组别') return row.g ? '答疑班' : '自习班';
  if (col === '期末数学成绩') return row.score;
  if (col === '基线成绩') return row.base;
  if (col === '学习时长') return row.study;
  if (col === '睡眠时长') return row.sleep;
  if (col === '出勤率') return row.attend;
  if (col === '学习动机') return row.motive;
  if (col === '手机使用时长') return row.phone;
};
const lines = [header.join(',')];
for (const row of rows) lines.push(header.map(c => cell(row, c)).join(','));
const csvLF = lines.join('\n') + '\n';
// demo.csv: 带 BOM + CRLF，顺便验证真实 Excel 风格 CSV 的读取
fs.writeFileSync(path.join(root, 'demo.csv'), '\uFEFF' + lines.join('\r\n') + '\r\n', 'utf8');
const js = [
  '/*! 稳不稳 · 内置模拟数据（仅演示）— 由 tests/generate-demo.mjs 生成，请勿手改 */',
  '(function (root, factory) {',
  "  if (typeof module === 'object' && module.exports) module.exports = factory();",
  '  else root.WenDemo = factory();',
  "})(typeof globalThis !== 'undefined' ? globalThis : this, function () {",
  "  return { name: '模拟数据 · 仅演示', note: '120 名学生的模拟研究数据：答疑班 vs 自习班，结局为期末数学成绩。数据完全虚构，仅用于演示方法，不能当作真实研究发现。', csv: " + JSON.stringify(csvLF) + ' };',
  '});',
  ''
].join('\n');
fs.writeFileSync(path.join(root, 'demo-data.js'), js, 'utf8');
console.log('wrote demo.csv and demo-data.js; rows=' + rows.length);
