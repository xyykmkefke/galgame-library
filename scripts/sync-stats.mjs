// galgame 文档统计自动对账：复用 check-version 的 facts 口径，把 README/HANDOVER/manifest/index
// 里随数据漂移的统计数字回写到当前数据。改完再跑 check-version 应通过。
// 用法：node scripts/sync-stats.mjs [--dry]
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { parseWindow } from './window-data.mjs';
import { writeFileAtomic } from './util.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const dry = process.argv.includes('--dry');
const read = (p) => readFile(path.join(ROOT, p), 'utf8');

// ---------- facts（与 check-version.mjs 同口径）----------
const main = parseWindow(await read('data/galgames.js'), 'GL_DATA');
const glExtra = parseWindow(await read('data/vndb-extra.js'), 'GL_VNDB_EXTRA');
const extra = glExtra.list; const extraMeta = glExtra.meta || {};
const bgm = parseWindow(await read('data/bgm-extra.js'), 'GL_BGM_EXTRA').list;
const glRecent = parseWindow(await read('data/recent-extra.js'), 'GL_RECENT');
const recent = glRecent.list; const recentMeta = glRecent.meta || {};
const series = parseWindow(await read('data/series.js'), 'GL_SERIES').meta;
const hidden = main.filter((x) => x.k === 'off').length;
const total = main.length + bgm.length + extra.length + recent.length;
const visible = total - hidden;
const allEntries = [...main, ...extra, ...bgm, ...recent];
const platformSet = new Set();
allEntries.forEach((x) => (x.pl || []).forEach((p) => platformSet.add(p)));
const platformCovered = allEntries.filter((x) => (x.pl || []).length).length;
const platformMulti = allEntries.filter((x) => (x.pl || []).length > 1).length;
const devAliasMap = (parseWindow(await read('data/dev-alias.js'), 'GL_DEV_ALIAS') || {}).map || {};
const devCounts = new Map();
allEntries.forEach((x) => {
  if (!x.dev || !x.dev.length) return;
  const seen = new Set();
  x.dev.forEach((d) => { const c = devAliasMap[d] || d; if (seen.has(c)) return; seen.add(c); devCounts.set(c, (devCounts.get(c) || 0) + 1); });
});
const devTotal = devCounts.size;
const devGe2 = [...devCounts.values()].filter((n) => n >= 2).length;
const isLatin = (s) => /^[\x20-\x7e]+$/.test(String(s || ''));
const aliasStats = (list) => {
  let items = 0; let writings = 0; let latin = 0;
  list.forEach((x) => { if (!Array.isArray(x.al) || !x.al.length) return; items += 1; writings += x.al.length; latin += x.al.filter(isLatin).length; });
  return { items, writings, latin };
};
const ea = aliasStats(extra); const ra = aliasStats(recent);
const aliasWritings = ea.writings + ra.writings;
const aliasLatinPct = aliasWritings ? Math.round((ea.latin + ra.latin) / aliasWritings * 100) : 0;
const extraWithLen = extra.filter((x) => x.l > 0).length;
const recentWithLen = recent.filter((x) => x.l > 0).length;

let md = await read('README.md');
let ho = await read('HANDOVER.md');
let manifest = await read('manifest.webmanifest');
let html = await read('index.html');
const log = [];
// 用回调返回固定字符串，杜绝 $ 与数字粘连
const edit = (text, re, to, tag) => { let c = 0; const out = text.replace(re, () => { c += 1; return to; }); if (c) log.push(`${tag || ''}${re} -> ${to}${c > 1 ? ` ×${c}` : ''}`); return out; };

// README 按行处理（规模行 / 新作源行）
md = md.split('\n').map((line) => {
  if (line.startsWith('- 规模：')) {
    const nl = line.replace(/\d+ 条（主库 \d+ 含 \d+ 条非 gal 标记 \+ Bangumi 关联 \d+ \+ VNDB 扩展 \d+ \+ 新作索引 \d+；默认可见 \d+ 条/,
      `${total} 条（主库 ${main.length} 含 ${hidden} 条非 gal 标记 + Bangumi 关联 ${bgm.length} + VNDB 扩展 ${extra.length} + 新作索引 ${recent.length}；默认可见 ${visible} 条`);
    if (nl !== line) log.push('README 规模行已同步'); return nl;
  }
  if (line.startsWith('- 新作源')) {
    const nl = line
      .replace(/抓取 \d+ 条，跳过已在主库 \/ 扩展库的 \d+ 条/, `抓取 ${recentMeta.fetched} 条，跳过已在主库 / 扩展库的 ${recentMeta.skippedExisting} 条`)
      .replace(/最终 \*\*\d+ 条\*\*/, `最终 **${recent.length} 条**`);
    if (nl !== line) log.push('README 新作源行已同步'); return nl;
  }
  return line;
}).join('\n');
// README 其余（独特短语；「有详情别名」与「已带时长」分别锚定，避免互顶）
md = edit(md, /\d+ 个系列 \/ \d+ 部作品/, `${series.series} 个系列 / ${series.items} 部作品`);
md = edit(md, /扩展库 \d+ 条、新作 \d+ 条也补了别名/, `扩展库 ${ea.items} 条、新作 ${ra.items} 条也补了别名`);
md = edit(md, /合计 \d+ 个写法，\d+% 为纯拉丁/, `合计 ${aliasWritings} 个写法，${aliasLatinPct}% 为纯拉丁`);
md = edit(md, /汇总 \d+ 个平台（覆盖 \d+ 部、\d+ 部多平台）/, `汇总 ${platformSet.size} 个平台（覆盖 ${platformCovered} 部、${platformMulti} 部多平台）`);
md = edit(md, /汇总 \d+ 个开发商/, `汇总 ${devTotal} 个开发商`);
md = edit(md, /默认列出 2 部及以上（\d+ 个）/, `默认列出 2 部及以上（${devGe2} 个）`);
md = edit(md, /扩展库 \d+ 条、新作 \d+ 条已带时长/, `扩展库 ${extraWithLen} 条、新作 ${recentWithLen} 条已带时长`);
// manifest / index 描述里的作品数
manifest = edit(manifest, /\d+ 部作品（\d+ 部非 gal 默认隐藏）/, `${total} 部作品（${hidden} 部非 gal 默认隐藏）`, 'manifest: ');
html = edit(html, /\d+ 部日系作品（\d+ 部 Bangumi 主库 \+ \d+ 部 Bangumi 关联 \+ \d+ 部 VNDB 扩展 \+ \d+ 部 2025 年起新作，其中 \d+ 部非 gal 默认隐藏/,
  `${total} 部日系作品（${main.length} 部 Bangumi 主库 + ${bgm.length} 部 Bangumi 关联 + ${extra.length} 部 VNDB 扩展 + ${recent.length} 部 2025 年起新作，其中 ${hidden} 部非 gal 默认隐藏`, 'index: ');
// HANDOVER 描述数量说明
ho = ho.split('\n').map((line) => {
  if (line.includes('description` 含作品数')) { const nl = line.replace(/（当前 \d+）/, `（当前 ${total}）`); if (nl !== line) log.push('HANDOVER 描述数量已同步'); return nl; }
  return line;
}).join('\n');

console.log(`\n[${dry ? 'DRY' : 'SYNC'}] 共拟修改 ${log.length} 处：`);
log.forEach((l) => console.log('  ' + l));
if (!dry) {
  await writeFileAtomic(path.join(ROOT, 'README.md'), md);
  await writeFileAtomic(path.join(ROOT, 'HANDOVER.md'), ho);
  await writeFileAtomic(path.join(ROOT, 'manifest.webmanifest'), manifest);
  await writeFileAtomic(path.join(ROOT, 'index.html'), html);
  console.log('已写回 README / HANDOVER / manifest / index.html');
}