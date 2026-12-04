// 用本地 VNDB 全量标题索引（scripts/fetch-vndb-titles.mjs）离线给未匹配主库条目找 VNDB 对应。
// 只读索引与本地数据，不写主库；结果写 data/build/vndb-offline-match.json 供复核。
//
// 用法：
//   node scripts/match-vndb-offline.mjs                预演，打印统计与前 30 条
//   node scripts/match-vndb-offline.mjs --verbose      打印全部命中的多候选 / 歧义明细
//
// 匹配口径（比 A5 在线搜索更严）：
//   - 标题归一后必须完全相等（VNDB 主标题 / 罗马字 / 各语言标题 / 别名 vs 主库原名 / 中文名 / Bangumi 别名 / 月幕名）
//   - 发售年差 ≤ 3 年；同一 VNDB id 不重复分配给多条主库
//   - 多个候选时只接受「命中键数严格更多」的最高分；同分视为歧义，跳过

import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { titleKey } from './text-key.mjs';
import { parseWindow } from './window-data.mjs';
import { writeFileAtomic } from './util.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const INDEX = path.join(ROOT, 'data', 'build', 'vndb-titles.json');
const MAIN = path.join(ROOT, 'data', 'galgames.js');
const VNDB = path.join(ROOT, 'data', 'vndb.js');
const YMGAL = path.join(ROOT, 'data', 'ymgal.js');
const OUT = path.join(ROOT, 'data', 'build', 'vndb-offline-match.json');
const VERBOSE = process.argv.includes('--verbose');

function yearOf(value) {
  const m = String(value || '').match(/^(\d{4})/);
  return m ? Number(m[1]) : 0;
}

const isCjk = (s) => /[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff]/.test(s);

// 开发商一致性：两边都是纯拉丁名时要求至少一个词重合，否则视为不同作品；
// 任一侧含日文 / 中文时无法可靠比较，直接放行（交给标题与年份把关）
function devTokens(value) {
  return String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ')
    .split(' ').filter((t) => t.length >= 3);
}

function devCompatible(mainDev, vnDev) {
  const devText = Array.isArray(mainDev) ? mainDev.join(' ') : String(mainDev || '');
  if (!devText || !vnDev) return true;
  if (isCjk(devText) || isCjk(vnDev)) return true;
  const a = devTokens(devText);
  const b = devTokens(vnDev);
  if (!a.length || !b.length) return true;
  // 只认完整词：子串匹配会让 arts/games/anim 这类通用词互相“兼容”
  // （实测同谓词在库里命中 1942 对仅子串重合的假兼容）。
  return a.some((x) => b.some((y) => x === y));
}

// 归一后的键太短容易误配：中文 2 字起，拉丁 / 假名 3 字起
function usableKey(key) {
  if (!key) return false;
  if (/^\d+$/.test(key)) return false;
  return isCjk(key) ? key.length >= 2 : key.length >= 3;
}

const index = JSON.parse(await readFile(INDEX, 'utf8'));
// 索引可能只抓了一部分（--limit 试跑 / 第一页后中断）：残缺索引会把上一轮可用的
// 离线结果整体覆盖成几条，必须拒绝生成。
if (!Array.isArray(index.list) || index.list.length < 10000) {
  console.error(`VNDB 标题索引疑似不完整（${Array.isArray(index.list) ? index.list.length : 0} 条 < 10000），拒绝生成离线结果；请先跑 npm run fetch-vndb-titles`);
  process.exit(1);
}
const main = parseWindow(await readFile(MAIN, 'utf8'), 'GL_DATA');
const vndb = parseWindow(await readFile(VNDB, 'utf8'), 'GL_VNDB');
const ymgal = existsSync(YMGAL) ? parseWindow(await readFile(YMGAL, 'utf8'), 'GL_YMGAL') : { map: {} };

// 索引：归一标题 -> [VN 序号]
const byKey = new Map();
function addIndex(key, i) {
  let arr = byKey.get(key);
  if (!arr) { arr = []; byKey.set(key, arr); }
  if (arr[arr.length - 1] !== i) arr.push(i);
}
index.list.forEach((vn, i) => {
  const keys = new Set();
  const push = (v) => { const k = titleKey(v); if (usableKey(k)) keys.add(k); };
  push(vn.t); push(vn.a);
  (vn.ti || []).forEach((x) => { push(x.t); push(x.la); });
  (vn.n || []).forEach(push);
  keys.forEach((k) => addIndex(k, i));
});
console.log(`索引：${index.list.length} 部 VN，${byKey.size} 个标题键`);

const usedVndb = new Set(Object.values(vndb.map || {}).map((x) => String(x.v || '').replace(/^v/, '')).filter(Boolean));
const matchedIds = new Set(Object.keys(vndb.map || {}).filter((id) => vndb.map[id] && vndb.map[id].v));
// 人工修正表里 reject 的 id 是「确认过不该映射」的结论：匹配阶段就跳过，
// 否则每轮都会把它当新命中报出来（apply 虽会拦下，但输出会误导复核）。
const corrections = existsSync(path.join(ROOT, 'data', 'vndb-corrections.json'))
  ? JSON.parse(await readFile(path.join(ROOT, 'data', 'vndb-corrections.json'), 'utf8'))
  : {};
const rejectIds = new Set(Object.keys(corrections.reject || {}));
// accept/replace 由人工修正表决定：离线脚本不该再为这些 id 生成提案，
// 它们指定的 v 也要先占住，避免被分配给别的条目。
const manualMaps = [corrections.accept || {}, corrections.replace || {}];
const manualIds = new Set(manualMaps.flatMap((m) => Object.keys(m)));
const manualV = manualMaps.flatMap((m) => Object.values(m).map((x) => String((x && x.v) || '').replace(/^v/, ''))).filter(Boolean);
manualV.forEach((v) => usedVndb.add(v));

const proposals = [];
const ambiguous = [];
const rejected = { year: 0, tie: 0, used: 0, dev: 0 };
let unmatched = 0;
const candidates = [];

for (const item of main) {
  if (item.k === 'off') continue;
  const id = String(item.i);
  if (matchedIds.has(id)) continue;
  if (rejectIds.has(id)) continue;
  if (manualIds.has(id)) continue;
  unmatched += 1;

  const want = new Set();
  const sources = [];
  const push = (v, src) => {
    const k = titleKey(v);
    if (!usableKey(k)) return;
    if (want.has(k)) return;
    want.add(k);
    sources.push({ k, src });
  };
  push(item.n, 'name');
  push(item.cn, 'cn');
  (item.al || []).forEach((a) => push(a, 'bgm-alias'));
  const ym = ymgal.map && ymgal.map[id];
  if (ym) {
    push(ym.n, 'ymgal');
    push(ym.cn, 'ymgal-cn');
    (ym.al || []).forEach((a) => push(a, 'ymgal-alias'));
  }
  if (!want.size) continue;

  const year = yearOf(item.d);
  const seen = new Map(); // vn index -> { keys:[], gap }
  for (const { k, src } of sources) {
    const arr = byKey.get(k);
    if (!arr) continue;
    for (const vi of arr) {
      const vn = index.list[vi];
      const vy = yearOf(vn.d);
      const gap = year && vy ? Math.abs(vy - year) : 9;
      if (gap > 3) { rejected.year += 1; continue; }
      if (!devCompatible(item.dev, vn.dv)) { rejected.dev += 1; continue; }
      const cur = seen.get(vi) || { vi, keys: [], gap, srcs: [] };
      cur.keys.push(k);
      cur.srcs.push(src);
      if (gap < cur.gap) cur.gap = gap;
      seen.set(vi, cur);
    }
  }
  if (!seen.size) continue;

  const ranked = [...seen.values()].map((x) => {
    const vn = index.list[x.vi];
    return { ...x, vn, count: x.keys.length, vc: vn.vc || 0 };
  }).sort((a, b) =>
    (b.count - a.count) ||
    (a.gap - b.gap) ||
    (b.vc - a.vc) ||
    (Number(a.vn.i) - Number(b.vn.i)));

  const top = ranked[0];
  const second = ranked[1];
  const vnId = String(top.vn.i);
  const base = {
    id: item.i,
    name: item.cn || item.n,
    key: top.keys[0],
    keys: top.keys,
    srcs: top.srcs,
    v: 'v' + vnId,
    t: top.vn.t,
    d: top.vn.d,
    r: top.vn.r,
    vc: top.vn.vc,
    dv: top.vn.dv,
    gap: top.gap,
  };
  candidates.push({
    vnId,
    tie: !!(second && second.count === top.count),
    alt: second ? { v: 'v' + second.vn.i, t: second.vn.t, d: second.vn.d } : null,
    base,
  });
}

// 全局分配：证据更强的候选先占 VN（count 降序 → gap 升序 → 票数降序 → VN id），
// 避免靠前的弱命中抢走靠后强命中的同一 VN；同分歧义不占用。
candidates.sort((a, b) =>
  (b.base.keys.length - a.base.keys.length) ||
  (a.base.gap - b.base.gap) ||
  ((b.base.vc || 0) - (a.base.vc || 0)) ||
  (Number(a.vnId) - Number(b.vnId)));
for (const c of candidates) {
  if (c.tie) { ambiguous.push({ ...c.base, alt: c.alt }); rejected.tie += 1; continue; }
  if (usedVndb.has(c.vnId)) { rejected.used += 1; continue; }
  usedVndb.add(c.vnId);
  proposals.push(c.base);
}

const at = new Date().toISOString();
const out = {};
proposals.forEach((p) => {
  out[String(p.id)] = {
    ok: true,
    keyword: p.key,
    v: p.v,
    t: p.t,
    d: p.d,
    r: p.r,
    vc: p.vc,
    dv: p.dv,
    src: 'offline',
    at,
  };
});
// 歧义候选也落盘：最需要人工裁决的一类，过去只打印到终端。
ambiguous.forEach((p) => {
  if (out[String(p.id)]) return;
  out[String(p.id)] = {
    ok: false,
    reason: 'ambiguous',
    v: p.v,
    t: p.t,
    d: p.d,
    alt: p.alt || null,
    src: 'offline',
    at,
  };
});
// 索引溯源：apply 侧可据此判断结果是否基于残缺/陈旧索引
out._meta = { at, indexCount: index.list.length, indexAt: (index.meta && index.meta.generatedAt) || '' };
await writeFileAtomic(OUT, JSON.stringify(out), 'utf8');

console.log(`未匹配可见条目 ${unmatched} 条`);
console.log(`离线命中 ${proposals.length} 条（年份不符 ${rejected.year}、开发商不符 ${rejected.dev}、同分歧义 ${rejected.tie}、VN 已占用 ${rejected.used}）`);
const byGap = {};
proposals.forEach((p) => { byGap[p.gap] = (byGap[p.gap] || 0) + 1; });
console.log('年份差分布：' + Object.keys(byGap).sort().map((k) => `${k}年 ${byGap[k]}`).join(' · '));
proposals.slice(0, 30).forEach((p) => console.log(`  [${p.id}] ${p.name} -> ${p.t} (${p.v}, ${p.d || '无日期'}, gap ${p.gap}, 键 ${p.keys.length})`));
if (ambiguous.length) {
  console.log(`歧义 ${ambiguous.length} 条（未采纳，可人工复核）`);
  (VERBOSE ? ambiguous : ambiguous.slice(0, 10)).forEach((p) => console.log(`  ?[${p.id}] ${p.name} -> ${p.t} (${p.v}) | 备选 ${p.alt.v} ${p.alt.t}`));
}
console.log(`\n输出：${OUT}`);
