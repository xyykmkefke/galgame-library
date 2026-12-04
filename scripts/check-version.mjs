// 版本一致性门禁：发布前比对所有版本号与文档里的关键数字，不一致就以非 0 退出。
// 用法：node scripts/check-version.mjs
//
// 覆盖：package / package-lock（两处）/ index.html（meta + 页脚）/ manifest / sw 缓存名 /
//       README 状态行 / HANDOVER 文档头与 43.1 版本表 / 描述里的作品数与系列数 /
//       README 新作源与扩展源段落（分流数 / 最终数 / 题材覆盖率）/
//       HANDOVER 基线里的 check-version 项数自校验 /
//       verify 项数三处一致 / SW 预缓存清单（data/*.js 与 index.html 引用）/ 图标引用存在并预缓存 /
//       npm script 目标文件 / npm script 反向写入 README / index.html 体积预算 / 站点地址四处一致 / CI 工作流含三道门禁。

import { readFile, readdir, access } from 'node:fs/promises';
import path from 'node:path';
import { parseWindow } from './window-data.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const fails = [];
const warns = [];
const pass = [];

function check(name, ok, detail) {
  if (ok) pass.push(name + (detail ? '（' + detail + '）' : ''));
  else fails.push(name + (detail ? '：' + detail : ''));
}

const read = (p) => readFile(path.join(ROOT, p), 'utf8');
const pkg = JSON.parse(await read('package.json'));
const V = String(pkg.version);

// ---------- 数据规模 ----------
const main = parseWindow(await read('data/galgames.js'), 'GL_DATA');
const extra = parseWindow(await read('data/vndb-extra.js'), 'GL_VNDB_EXTRA').list;
const extraMeta = parseWindow(await read('data/vndb-extra.js'), 'GL_VNDB_EXTRA').meta || {};
const bgm = parseWindow(await read('data/bgm-extra.js'), 'GL_BGM_EXTRA').list;
const recent = parseWindow(await read('data/recent-extra.js'), 'GL_RECENT').list;
const recentMeta = parseWindow(await read('data/recent-extra.js'), 'GL_RECENT').meta || {};
const series = parseWindow(await read('data/series.js'), 'GL_SERIES').meta;
const hidden = main.filter((x) => x.k === 'off').length;
const total = main.length + bgm.length + extra.length + recent.length;
const visible = total - hidden;

// ---------- 版本号 ----------
const lock = JSON.parse(await read('package-lock.json'));
check('package-lock 顶层版本', String(lock.version) === V, `${lock.version} != ${V}`);
check('package-lock packages[""] 版本', String(lock.packages?.['']?.version) === V,
  `${lock.packages?.['']?.version} != ${V}`);

const html = await read('index.html');
// 应用壳体积预算：index.html 是首屏唯一阻塞资源，内联样式/脚本一涨就是整页变大。
// 现约 341KB 原文 / 93KB gzip；超 400KB 视为回归（拆文件或删冗余再发版）。
const htmlBytes = Buffer.byteLength(html, 'utf8');
check('index.html 体积预算 <400KB', htmlBytes < 400 * 1024, (htmlBytes / 1024).toFixed(0) + 'KB');
const metaV = (html.match(/<meta\s+name="version"\s+content="([^"]+)"/) || [])[1];
check('index.html <meta name="version">', metaV === V, `${metaV} != ${V}`);
const footV = (html.match(/id="appVersion"[^>]*>v([\d.]+)</) || [])[1];
check('index.html 页脚版本', footV === V, `${footV} != ${V}`);

const manifest = JSON.parse(await read('manifest.webmanifest'));
check('manifest 版本', String(manifest.version) === V, `${manifest.version} != ${V}`);

const sw = await read('sw.js');
const cache = (sw.match(/CACHE\s*=\s*'([^']+)'/) || [])[1] || '';
check('sw 缓存名格式', /^yuc-gl-shell-v\d+$/.test(cache), cache || '缺失');
// 同源还部署着番剧（yuc-anime-）/ 轻小说（yuc-ln-）等项目：activate 里清理旧缓存必须带本项目前缀守卫。
// 少了这一行，一次 SW 升级会把同源其他站的缓存一起删掉（v2.26.1 修过同类问题）。
const swGuard = /key\.indexOf\('yuc-gl-'\)\s*!==\s*0/.test(sw);
check('sw activate 只清本项目缓存', swGuard, swGuard ? '含前缀守卫' : '未找到 yuc-gl- 前缀守卫');

// ---------- README / HANDOVER 状态行 ----------
const readme = await read('README.md');
check('README 状态行', new RegExp('状态：\\*\\*v' + V.replace(/\./g, '\\.') + '\\*\\*').test(readme),
  (readme.match(/状态：\*\*v[\d.]+/i) || ['未找到'])[0]);

const handover = await read('HANDOVER.md');
check('HANDOVER 文档头当前状态', new RegExp('当前状态：\\*\\*v' + V.replace(/\./g, '\\.') + '\\*\\*').test(handover),
  (handover.match(/当前状态：\*\*v[\d.]+/i) || ['未找到'])[0]);

// 43.1 版本表
const tableRows = {
  'package.json': V,
  'package-lock.json': V,
  'index.html': V,
  'README.md': 'v' + V,
  'manifest.webmanifest': V,
  'sw.js': 'v' + ((cache.match(/v(\d+)$/) || [])[1] || ''),
  'HANDOVER.md': 'v' + V,
};
Object.entries(tableRows).forEach(([file, want]) => {
  const line = handover.split('\n').find((l) => l.startsWith('| `' + file + '`'));
  if (!line) { fails.push('43.1 版本表缺少 ' + file); return; }
  const cells = line.split('|').map((c) => c.trim()).filter(Boolean);
  const value = cells[cells.length - 1];
  check('43.1 版本表 ' + file, value === want, `${value} != ${want}`);
});

// HANDOVER 文档头与 43.1 说明里的主库/隐藏作品数，也随数据变化漂移
const headNums = handover.match(/当前状态：\*\*v[\d.]+\*\*（主库 (\d+) 条，其中 (\d+) 条非 gal 默认隐藏/);
check('HANDOVER 头部主库数', !!headNums && Number(headNums[1]) === main.length,
  headNums ? `${headNums[1]} != ${main.length}` : '未找到头部计数');
check('HANDOVER 头部隐藏数', !!headNums && Number(headNums[2]) === hidden,
  headNums ? `${headNums[2]} != ${hidden}` : '未找到头部计数');
const descNote = handover.split('\n').find((l) => l.includes('description` 含作品数')) || '';
const noteCount = Number((descNote.match(/（当前 (\d+)）/) || [])[1] || 0);
check('HANDOVER 描述数量说明', noteCount === total, descNote ? `${noteCount} != ${total}` : '未找到说明行');

// verify 项数：README 开发段、HANDOVER 头部状态行、当前验收基线三处必须同一数字
// （§114 加断言后头部仍写 275，README 与基线已改 277，漂了三节才被发现）
const verifyCounts = [
  Number((readme.match(/npm run verify\s+#[^\n]*?（(\d+) 项/) || [])[1] || 0),
  Number((handover.match(/`npm run verify` \*\*(\d+)\/\1\*\*/) || [])[1] || 0),
  Number((handover.match(/`verify` (\d+)\/\1。/) || [])[1] || 0),
];
check('README verify 项数', verifyCounts[0] > 0,
  verifyCounts[0] ? String(verifyCounts[0]) : '未找到说明行');
check('HANDOVER verify 项数与 README 一致',
  verifyCounts.every((n) => n > 0 && n === verifyCounts[0]),
  `README ${verifyCounts[0] || '未找到'} / 头部 ${verifyCounts[1] || '未找到'} / 基线 ${verifyCounts[2] || '未找到'}`);

// ---------- 描述里的作品数 ----------
check('manifest description 作品数', manifest.description.includes(`${total} 部作品（${hidden} 部非 gal 默认隐藏）`),
  manifest.description.slice(0, 40));

const indexDesc = (html.match(/<meta\s+name="description"\s+content="([^"]*)"/) || [])[1] || '';
check('index description 作品数',
  indexDesc.includes(`${total} 部日系作品（${main.length} 部 Bangumi 主库 + ${bgm.length} 部 Bangumi 关联 + ${extra.length} 部 VNDB 扩展 + ${recent.length} 部 2025 年起新作，其中 ${hidden} 部非 gal 默认隐藏`),
  indexDesc.slice(0, 60));

const scaleLine = readme.split('\n').find((l) => l.startsWith('- 规模：')) || '';
check('README 规模行',
  scaleLine.includes(`${total} 条（主库 ${main.length} 含 ${hidden} 条非 gal 标记 + Bangumi 关联 ${bgm.length} + VNDB 扩展 ${extra.length} + 新作索引 ${recent.length}；默认可见 ${visible} 条`),
  scaleLine.slice(0, 70) || '未找到');

const seriesLine = readme.split('\n').find((l) => l.includes('个系列 /')) || '';
check('README 系列数',
  seriesLine.includes(`${series.series} 个系列 / ${series.items} 部作品`),
  seriesLine.slice(0, 60) || '未找到');

// ---------- README 里的数据事实（匹配数 / 时长 / 别名 / 题材覆盖） ----------
const vndbMap = parseWindow(await read('data/vndb.js'), 'GL_VNDB').map || {};
const ymgalMap = parseWindow(await read('data/ymgal.js'), 'GL_YMGAL').map || {};
const matched = Object.keys(vndbMap).length;
const withLen = Object.values(vndbMap).filter((x) => x && x.l > 0).length;
const ymMatched = Object.keys(ymgalMap).length;
const ymAliased = Object.keys(ymgalMap).filter((id) => Array.isArray(ymgalMap[id].al) && ymgalMap[id].al.length).length;

const fmt = (got, want) => (got === want ? String(want) : `${got} != ${want}`);

const vLine = readme.split('\n').find((l) => l.includes('当前匹配') && l.includes('VNDB 时长')) || '';
const vFacts = vLine.match(/当前匹配 (\d+) 条[\s\S]*?其中 (\d+) 条带 VNDB 时长/);
check('README VNDB 匹配数', !!vFacts && Number(vFacts[1]) === matched, vFacts ? fmt(Number(vFacts[1]), matched) : '未找到说明行');
check('README VNDB 时长数', !!vFacts && Number(vFacts[2]) === withLen, vFacts ? fmt(Number(vFacts[2]), withLen) : '未找到说明行');

const yLine = readme.split('\n').find((l) => l.includes('有详情别名')) || '';
const yFacts = yLine.match(/当前匹配 (\d+) 条[\s\S]*?其中 (\d+) 条有详情别名/);
check('README 月幕匹配数', !!yFacts && Number(yFacts[1]) === ymMatched, yFacts ? fmt(Number(yFacts[1]), ymMatched) : '未找到说明行');
check('README 月幕别名数', !!yFacts && Number(yFacts[2]) === ymAliased, yFacts ? fmt(Number(yFacts[2]), ymAliased) : '未找到说明行');

const gLine = readme.split('\n').find((l) => l.includes('题材覆盖率')) || '';
const gFacts = gLine.match(/题材覆盖率 ([\d.]+)%（(\d+)\/(\d+)）/);
const genreCount = main.filter((x) => x.tg && x.tg.length).length;
check('README 题材覆盖数', !!gFacts && Number(gFacts[2]) === genreCount && Number(gFacts[3]) === main.length,
  gFacts ? fmt(Number(gFacts[2]), genreCount) + '/' + fmt(Number(gFacts[3]), main.length) : '未找到说明行');
check('README 题材覆盖比例', !!gFacts && gFacts[1] === (genreCount / main.length * 100).toFixed(1),
  gFacts ? fmt(gFacts[1], (genreCount / main.length * 100).toFixed(1)) + '%' : '未找到说明行');

// ---------- 别名体系的三组事实（组数 / 写法数 / 拉丁占比） ----------
const AG = parseWindow(await read('data/alias-groups.js'), 'GL_ALIAS_GROUPS');
// 组数取构建物 meta（并查集连通分量），写法数是查找表键数，两者口径不同
const devGroups = Number(AG.meta && AG.meta.devGroups) || 0;
const platGroups = Number(AG.meta && AG.meta.platGroups) || 0;
const groupWritings = Object.keys(AG.dev || {}).length + Object.keys(AG.plat || {}).length;
const aLine = readme.split('\n').find((l) => l.includes('开发商') && l.includes('个写法')) || '';
const aFacts = aLine.match(/开发商 (\d+) 组、平台 (\d+) 组，合计 (\d+) 个写法/);
check('README 别名组-开发商', !!aFacts && Number(aFacts[1]) === devGroups, aFacts ? fmt(Number(aFacts[1]), devGroups) : '未找到说明行');
check('README 别名组-平台', !!aFacts && Number(aFacts[2]) === platGroups, aFacts ? fmt(Number(aFacts[2]), platGroups) : '未找到说明行');
check('README 别名写法合计', !!aFacts && Number(aFacts[3]) === groupWritings, aFacts ? fmt(Number(aFacts[3]), groupWritings) : '未找到说明行');

const isLatinWriting = (s) => /^[\x20-\x7e]+$/.test(String(s || ''));
const aliasStats = (list) => {
  let items = 0;
  let writings = 0;
  let latin = 0;
  list.forEach((x) => {
    if (!Array.isArray(x.al) || !x.al.length) return;
    items += 1;
    writings += x.al.length;
    latin += x.al.filter(isLatinWriting).length;
  });
  return { items, writings, latin };
};
const extraAlias = aliasStats(extra);
const recentAlias = aliasStats(recent);
const aliasWritings = extraAlias.writings + recentAlias.writings;
const aliasLatinPct = Math.round((extraAlias.latin + recentAlias.latin) / aliasWritings * 100);
const eLine = readme.split('\n').find((l) => l.includes('扩展库') && l.includes('纯拉丁')) || '';
const eFacts = eLine.match(/扩展库 (\d+) 条、新作 (\d+) 条[\s\S]*?合计 (\d+) 个写法，(\d+)% 为纯拉丁/);
check('README 扩展库别名条数', !!eFacts && Number(eFacts[1]) === extraAlias.items, eFacts ? fmt(Number(eFacts[1]), extraAlias.items) : '未找到说明行');
check('README 新作别名条数', !!eFacts && Number(eFacts[2]) === recentAlias.items, eFacts ? fmt(Number(eFacts[2]), recentAlias.items) : '未找到说明行');
check('README 别名写法总数', !!eFacts && Number(eFacts[3]) === aliasWritings, eFacts ? fmt(Number(eFacts[3]), aliasWritings) : '未找到说明行');
check('README 别名拉丁占比', !!eFacts && Number(eFacts[4]) === aliasLatinPct, eFacts ? fmt(Number(eFacts[4]), aliasLatinPct) + '%' : '未找到说明行');


// ---------- 文档里的 npm run 命令必须真实存在（防重命名后文档失效） ----------
const docCommands = new Set();
[readme, handover].forEach((text) => {
  // 占位写法（如 `npm run X`）只有一个字母，按约定不算命令引用；真实脚本名都 ≥3 字符
  [...text.matchAll(/npm run ([a-z0-9-]+)/gi)].forEach((m) => { if (m[1].length >= 3) docCommands.add(m[1]); });
});
const pkgScripts = new Set(Object.keys(pkg.scripts || {}));
const missingCommands = [...docCommands].filter((c) => !pkgScripts.has(c));
check('文档命令均存在', missingCommands.length === 0,
  missingCommands.length ? missingCommands.slice(0, 5).join(', ') : docCommands.size + ' 个');
// 反向：package.json 里的每条 npm script 也必须在 README 出现（`npm start` 这种省略 run 的写法也认），
// 否则新增/改名脚本后文档悄悄漏掉，下一个人只能翻 scripts/ 头注释。
const undocumented = [...pkgScripts].filter((name) => !new RegExp('npm (?:run )?' + name + '(?![a-z0-9-])').test(readme));
check('npm script 均写入 README', undocumented.length === 0,
  undocumented.length ? undocumented.join(', ') : [...pkgScripts].length + ' 个');

// ---------- 平台 / 题材一览的计数（页面按四库合并后的 DATA 现算） ----------
const allEntries = [...main, ...extra, ...bgm, ...recent];
const platformSet = new Set();
allEntries.forEach((x) => (x.pl || []).forEach((p) => platformSet.add(p)));
const platformCovered = allEntries.filter((x) => (x.pl || []).length).length;
const platformMulti = allEntries.filter((x) => (x.pl || []).length > 1).length;
const pLine = readme.split('\n').find((l) => l.includes('个平台') && l.includes('多平台')) || '';
const pFacts = pLine.match(/汇总 (\d+) 个平台（覆盖 (\d+) 部、(\d+) 部多平台）/);
check('README 平台数', !!pFacts && Number(pFacts[1]) === platformSet.size, pFacts ? fmt(Number(pFacts[1]), platformSet.size) : '未找到说明行');
check('README 平台覆盖数', !!pFacts && Number(pFacts[2]) === platformCovered, pFacts ? fmt(Number(pFacts[2]), platformCovered) : '未找到说明行');
check('README 多平台数', !!pFacts && Number(pFacts[3]) === platformMulti, pFacts ? fmt(Number(pFacts[3]), platformMulti) : '未找到说明行');

const genreSet = new Set();
allEntries.forEach((x) => (x.tg || []).forEach((g) => genreSet.add(g)));
const gCountLine = readme.split('\n').find((l) => l.includes('全部') && l.includes('个题材')) || '';
const gCountFacts = gCountLine.match(/全部 (\d+) 个题材/);
check('README 题材数', !!gCountFacts && Number(gCountFacts[1]) === genreSet.size, gCountFacts ? fmt(Number(gCountFacts[1]), genreSet.size) : '未找到说明行');

// ---------- 开发商面板计数（按运行时同一套别名归一公式） ----------
const devAliasMap = (parseWindow(await read('data/dev-alias.js'), 'GL_DEV_ALIAS') || {}).map || {};
const devCounts = new Map();
allEntries.forEach((x) => {
  if (!x.dev || !x.dev.length) return;
  const seen = new Set();
  x.dev.forEach((d) => {
    const c = devAliasMap[d] || d;
    if (seen.has(c)) return;
    seen.add(c);
    devCounts.set(c, (devCounts.get(c) || 0) + 1);
  });
});
const devTotal = devCounts.size;
const devGe2 = [...devCounts.values()].filter((n) => n >= 2).length;
const dLine = readme.split('\n').find((l) => l.includes('个开发商') && l.includes('部及以上')) || '';
const dFacts = dLine.match(/汇总 (\d+) 个开发商[\s\S]*?默认列出 2 部及以上（(\d+) 个）/);
check('README 开发商总数', !!dFacts && Number(dFacts[1]) === devTotal, dFacts ? fmt(Number(dFacts[1]), devTotal) : '未找到说明行');
check('README 开发商≥2 部', !!dFacts && Number(dFacts[2]) === devGe2, dFacts ? fmt(Number(dFacts[2]), devGe2) : '未找到说明行');

// ---------- 主库别名规模 ----------
const mainWithAl = main.filter((x) => Array.isArray(x.al) && x.al.length).length;
const mainAliasTotal = main.reduce((n, x) => n + (Array.isArray(x.al) ? x.al.length : 0), 0);
const aliasLine = readme.split('\n').find((l) => l.includes('条作品带 Bangumi 别名')) || '';
const aliasFacts = aliasLine.match(/(\d+) 条作品带 Bangumi 别名（共 (\d+) 条）/);
check('README 主库别名作品数', !!aliasFacts && Number(aliasFacts[1]) === mainWithAl, aliasFacts ? fmt(Number(aliasFacts[1]), mainWithAl) : '未找到说明行');
check('README 主库别名总数', !!aliasFacts && Number(aliasFacts[2]) === mainAliasTotal, aliasFacts ? fmt(Number(aliasFacts[2]), mainAliasTotal) : '未找到说明行');

// ---------- 时长覆盖（README 时长筛选说明里的两个数字） ----------
const extraWithLen = extra.filter((x) => x.l > 0).length;
const recentWithLen = recent.filter((x) => x.l > 0).length;
const lenLine = readme.split('\n').find((l) => l.includes('已带时长')) || '';
const lenFacts = lenLine.match(/扩展库 (\d+) 条、新作 (\d+) 条已带时长/);
check('README 扩展库时长数', !!lenFacts && Number(lenFacts[1]) === extraWithLen, lenFacts ? fmt(Number(lenFacts[1]), extraWithLen) : '未找到说明行');
check('README 新作时长数', !!lenFacts && Number(lenFacts[2]) === recentWithLen, lenFacts ? fmt(Number(lenFacts[2]), recentWithLen) : '未找到说明行');

// ---------- README 新作源段落（例行刷新 +3 时会变，v2.51.29 漏同步过） ----------
const recentPara = readme.split('\n').find((l) => l.startsWith('- 新作源')) || '';
const recentNums = recentPara.match(/抓取 (\d+) 条，跳过已在主库 \/ 扩展库的 (\d+) 条[\s\S]*?最终 \*\*(\d+) 条\*\*/);
const recentNumsOk = !!recentNums && Number(recentNums[1]) === recentMeta.fetched &&
  Number(recentNums[2]) === recentMeta.skippedExisting && Number(recentNums[3]) === recent.length;
check('README 新作抓取/跳过/最终数', recentNumsOk,
  recentNumsOk ? `${recentMeta.fetched} / ${recentMeta.skippedExisting} / ${recent.length}`
    : `文档 ${recentNums ? recentNums.slice(1).join(' / ') : '未找到'} != 数据 ${recentMeta.fetched} / ${recentMeta.skippedExisting} / ${recent.length}`);
const recentTg = recent.filter((x) => Array.isArray(x.tg) && x.tg.length).length;
const recentTgPct = (recentTg / recent.length * 100).toFixed(1);
const recentPctDoc = (recentPara.match(/覆盖率 ([\d.]+)%，冷启动客观限制/) || [])[1];
check('README 新作题材覆盖率', recentPctDoc === recentTgPct,
  recentPctDoc === recentTgPct ? recentTgPct + '%' : `${recentPctDoc || '未找到'} != ${recentTgPct}%`);

// ---------- README 扩展源段落（整包重抓时才会变，但同样没人守） ----------
const extraPara = readme.split('\n').find((l) => l.startsWith('- 扩展源')) || '';
const exSum = Number((extraPara.match(/合计 (\d+) 条/) || [])[1] || 0);
const exWantSum = (extraMeta.limit || 0) + (extraMeta.popularity?.added || 0) +
  (extraMeta.related?.added || 0) + (extraMeta.developer?.added || 0);
const exPrune = Number((extraPara.match(/裁剪 (\d+) 条/) || [])[1] || 0);
const exFinal = Number((extraPara.match(/最终 \*\*(\d+) 条\*\*/) || [])[1] || 0);
const exNumsOk = exSum === exWantSum && exPrune === (extraMeta.prune?.removed || 0) && exFinal === extra.length;
check('README 扩展源分流数与数据一致', exNumsOk,
  exNumsOk ? `${exSum} / ${exPrune} / ${exFinal}`
    : `文档 ${exSum} / ${exPrune} / ${exFinal} != 数据 ${exWantSum} / ${extraMeta.prune?.removed} / ${extra.length}`);
const extraTg = extra.filter((x) => Array.isArray(x.tg) && x.tg.length).length;
const extraTgPct = (extraTg / extra.length * 100).toFixed(1);
const extraPctDoc = (extraPara.match(/覆盖率 ([\d.]+)%/) || [])[1];
check('README 扩展题材覆盖率', extraPctDoc === extraTgPct,
  extraPctDoc === extraTgPct ? extraTgPct + '%' : `${extraPctDoc || '未找到'} != ${extraTgPct}%`);

// ---------- CI 工作流：命令存在、三道门禁都在列 ----------
const ciRaw = await read('.github/workflows/ci.yml');
// 先去掉整行注释与行尾注释，避免「注释里写着 npm run check-data」也算门禁存在。
const ciCode = ciRaw.split('\n')
  .map((l) => l.replace(/\s+#.*$/, ''))
  .filter((l) => !/^\s*#/.test(l))
  .join('\n');
const ciCommands = [...new Set([...ciCode.matchAll(/npm run ([a-z0-9-]+)/g)].map((m) => m[1]))];
const ciMissing = ciCommands.filter((c) => !pkgScripts.has(c));
check('CI 命令均存在', ciMissing.length === 0, ciMissing.length ? ciMissing.join(', ') : ciCommands.length + ' 个');
check('CI 含版本门禁', ciCommands.includes('check-version'));
// §113 只要求「有 check-version」，把 check-data / verify 步骤删掉门禁照样全绿；
// verify 在 CI 里是直接跑 `node scripts/verify.mjs --keep`，不走 npm script，需单独匹配。
check('CI 含数据校验', ciCommands.includes('check-data'));
check('CI 含浏览器验收', /npm run verify|node scripts\/verify\.mjs/.test(ciCode));
// 允许门禁失败的写法（continue-on-error / if: false）等于把门禁拆掉，必须拦住。
const ciSoft = /continue-on-error:\s*true|if:\s*false/i.test(ciCode);
check('CI 门禁未容错', !ciSoft, ciSoft ? '存在 continue-on-error: true 或 if: false' : '无容错');

// ---------- 站点地址四处一致（canonical / og:url / sitemap loc / robots Sitemap） ----------
// 换仓库名或迁域名时这几处最容易漏改：canonical 与 og:url 影响分享与收录，sitemap/robots 影响抓取。
const SITE_URL = 'https://xyykmkefke.github.io/galgame-library/';
const siteRefs = {
  canonical: (html.match(/<link rel="canonical" href="([^"]+)"/) || [])[1] || '',
  'og:url': (html.match(/<meta property="og:url" content="([^"]+)"/) || [])[1] || '',
  'sitemap loc': ((await read('sitemap.xml')).match(/<loc>([^<]+)<\/loc>/) || [])[1] || '',
  'robots Sitemap': ((await read('robots.txt')).match(/Sitemap:\s*(\S+)/) || [])[1] || '',
};
const siteOk = (v) => v === SITE_URL || v === SITE_URL + 'sitemap.xml';
const siteBad = Object.entries(siteRefs).filter(([, v]) => !siteOk(v)).map(([k, v]) => `${k} ${v || '缺失'}`);
check('站点地址四处一致', siteBad.length === 0,
  siteBad.length ? siteBad.join(' / ') + ` != ${SITE_URL}` : SITE_URL);

// ---------- SW 预缓存清单：与磁盘 / index.html 引用三方一致 ----------
// 少一个数据文件 → 断网时该数据源整个缺失；多一个（文件已删）→ install 阶段 404，SW 根本装不上。
const dataFiles = (await readdir(path.join(ROOT, 'data'))).filter((f) => f.endsWith('.js')).sort();
const swData = [...sw.matchAll(/'\.\/data\/([^']+\.js)'/g)].map((m) => m[1]).sort();
const swDiff = dataFiles.filter((f) => !swData.includes(f)).map((f) => '缺 ' + f)
  .concat(swData.filter((f) => !dataFiles.includes(f)).map((f) => '多 ' + f));
check('SW 预缓存与 data/*.js 一致', swDiff.length === 0,
  swDiff.length ? swDiff.join(', ') : dataFiles.length + ' 个');
const coreRefs = [...new Set([...sw.matchAll(/'\.\/([^']+\.(?:html|webmanifest|svg|png))'/g)].map((m) => m[1]))];
const coreMissing = [];
for (const rel of coreRefs) {
  try { await access(path.join(ROOT, rel)); } catch { coreMissing.push(rel); }
}
check('SW 应用壳文件存在', coreMissing.length === 0,
  coreMissing.length ? coreMissing.join(', ') : coreRefs.length + ' 个');
const htmlData = [...new Set([...html.matchAll(/data\/([a-z0-9-]+\.js)/g)].map((m) => m[1]))].sort();
const htmlMissing = htmlData.filter((f) => !swData.includes(f));
check('index.html 引用的数据文件均已预缓存', htmlMissing.length === 0,
  htmlMissing.length ? htmlMissing.join(', ') : htmlData.length + ' 个');

// ---------- 图标引用：manifest 与 index.html 里的图标必须存在且在 SW 预缓存清单 ----------
// 图标 404 不会报错：只是「安装到桌面」没有图标、iOS 主屏图标空白，
// 而 verify 在无头浏览器里看不到安装图标，属静默失效。
const iconRefs = new Set((manifest.icons || []).map((i) => i.src));
for (const tag of html.matchAll(/<link\b[^>]*>/g)) {
  if (!/rel="(?:icon|apple-touch-icon)"/.test(tag[0])) continue;
  const href = (tag[0].match(/href="([^"]+)"/) || [])[1];
  if (href) iconRefs.add(href);
}
const iconIssues = [];
for (const ref of iconRefs) {
  const rel = ref.replace(/^\.\//, '');
  try { await access(path.join(ROOT, rel)); } catch { iconIssues.push('缺文件 ' + rel); continue; }
  if (!coreRefs.includes(rel)) iconIssues.push('未预缓存 ' + rel);
}
check('图标引用均存在且已预缓存', iconRefs.size >= 3 && iconIssues.length === 0,
  iconIssues.length ? iconIssues.join(', ') : iconRefs.size + ' 个');

// ---------- npm script 目标文件存在 ----------
// 文档命令已核对过 package.json，但 package.json 指向的脚本被改名/删除时，
// 只有真正执行那一刻才会报错。这里逐条核对 node 脚本目标。
const nodeScripts = Object.entries(pkg.scripts || {})
  .map(([name, cmd]) => [name, (String(cmd).match(/^node\s+(\S+)/) || [])[1]])
  .filter(([, file]) => file);
const missingScripts = [];
for (const [name, file] of nodeScripts) {
  try { await access(path.join(ROOT, file)); } catch { missingScripts.push(`${name}→${file}`); }
}
check('npm script 目标文件存在', missingScripts.length === 0,
  missingScripts.length ? missingScripts.join(', ') : nodeScripts.length + ' 个');

// ---------- 缩水保护接线完整 ----------
// shrinkBlocked() 是 util.mjs 的导出；脚本要调用它必须自己 import 并定义 FORCE。
// 2026-12-01 实测 fetch-games / fetch-vndb 两处调用都没接上（缺 import 与 --force）：
// 平时不走写盘路径发现不了，一跑就在写完数据之前 ReferenceError，整轮抓取白做。
const shrinkUnwired = [];
for (const f of (await readdir(path.join(ROOT, 'scripts'))).filter((n) => n.endsWith('.mjs'))) {
  const src = await read(path.join('scripts', f));
  if (src.includes('export function shrinkBlocked')) continue;
  if (!src.includes('shrinkBlocked(')) continue;
  const wired = /import\s*\{[^}]*\bshrinkBlocked\b[^}]*\}\s*from\s*'\.\/util\.mjs'/.test(src)
    && /const FORCE\s*=\s*process\.argv\.includes\('--force'\)/.test(src);
  if (!wired) shrinkUnwired.push(f);
}
check('shrinkBlocked 调用点已接线（import + FORCE）', shrinkUnwired.length === 0,
  shrinkUnwired.length ? shrinkUnwired.join(', ') : '全部已接');

// 关键门禁必须真的被执行：改名/删除会在这里红，避免「计数不变但断言被拆成恒真」。
// 必须放在全部 check 之后（否则前面还没执行的检查会被误判为缺失）。
const REQUIRED_CHECKS = [
  'CI 含版本门禁', 'CI 含数据校验', 'CI 含浏览器验收', 'CI 门禁未容错',
  'sw 缓存名格式', 'SW 预缓存与 data/*.js 一致', 'shrinkBlocked 调用点已接线',
];
const missingRequired = REQUIRED_CHECKS.filter((n) =>
  !pass.some((p) => p === n || p.startsWith(n + '（')) &&
  !fails.some((f) => f === n || f.startsWith(n)));
check('关键门禁未被移除', missingRequired.length === 0,
  missingRequired.length ? missingRequired.join(', ') : REQUIRED_CHECKS.length + ' 项');

// ---------- 自校验：HANDOVER 基线里的 check-version 项数必须等于实际项数 ----------
// 加/删一项就得同步改基线行，否则文档会像 §124 的 verify 项数那样静默漂移；
// 这条把「本脚本一共几项」变成可自证的：totalCount = 已有项 + 本条自己。
const docCount = Number((handover.match(/`check-version` (\d+)\/\1/) || [])[1] || 0);
const totalCount = pass.length + fails.length + 1;
check('HANDOVER 基线 check-version 项数', docCount === totalCount,
  docCount === totalCount ? String(totalCount) : `${docCount || '未找到'} != ${totalCount}`);

// ---------- 输出 ----------
console.log(`版本 ${V} · 作品 ${total}（主库 ${main.length} + 关联 ${bgm.length} + 扩展 ${extra.length} + 新作 ${recent.length}，隐藏 ${hidden}）· 系列 ${series.series}/${series.items}`);
pass.forEach((p) => console.log('PASS  ' + p));
warns.forEach((w) => console.log('WARN  ' + w));
fails.forEach((f) => console.log('FAIL  ' + f));
console.log(`\n通过 ${pass.length}/${pass.length + fails.length}`);
if (fails.length) process.exit(1);
