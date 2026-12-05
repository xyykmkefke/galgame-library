// 从 Bangumi 镜像 API 抓取 galgame 条目，按年份分桶缓存后合并为 data/galgames.js
// 用法：
//   node scripts/fetch-games.mjs            增量：已有桶缓存直接复用
//   node scripts/fetch-games.mjs --refresh  清空缓存重抓
//   node scripts/fetch-games.mjs --tags=galgame,视觉小说   指定标签（默认见 TAGS）
//   node scripts/fetch-games.mjs --force    越过缩水保护（结果比现有少 ≥10% 时仍写盘）
//
// 镜像单次搜索 offset 上限为 1000（offset >= 1000 返回空数组），所以不能按 total 一路翻页，
// 必须按发售年份分桶，每桶内部翻页；末尾再用 heat / rank / score 三个排序各取前 1000 条兜底，
// 补上少量没有发售日、无法被年份桶命中的条目。
//
// 多个标签按 id 合并去重；桶缓存保留原始平台串（plr），平台归一规则调整后可离线重算。

import { mkdir, readFile, access, readdir, unlink } from 'node:fs/promises';
import path from 'node:path';
import { initials } from './build-pinyin.mjs';
import { genreIdsFromNames, rawTagNames, tagVotes, suppressRelationalGenres } from './genres.mjs';
import { fillGenres, tagNamesOf } from './genre-fill.mjs';
import { sleep, shrinkBlocked, writeFileAtomic } from './util.mjs';

const BASE = 'https://bgmapi.anibt.net';
const START_YEAR = 1980;
const END_YEAR = 2027;
const PAGE_SIZE = 20;
const OFFSET_LIMIT = 1000;
const DELAY_MS = 800;
const USER_AGENT = 'yuc-galgame-list/1.0';
const REFRESH = process.argv.includes('--refresh');
const FORCE = process.argv.includes('--force');

const tagArg = (process.argv.find((a) => a.startsWith('--tags=')) || '').slice(7);
// 默认只收日系 galgame 相关标签：ADV 覆盖大量非 gal 的冒险 / 解谜游戏，不纳入
const TAGS = tagArg
  ? tagArg.split(',').map((s) => s.trim()).filter(Boolean)
  : ['galgame', '视觉小说', '百合', 'BL', '拔作'];
const TAG_SLUG = new Map([['galgame', 'g'], ['视觉小说', 'vn'], ['ADV', 'adv']]);
// 完整 hex：只取前 8 位会让「百合 / 百合向」「拔作 / 拔作向」这类短词共用同一个
// 桶缓存文件名，增量模式第二个标签直接复用第一个标签的缓存，永不抓取。
const tagSlug = (tag) => TAG_SLUG.get(tag) || `t${Buffer.from(tag).toString('hex')}`;

const rootDir = path.resolve(import.meta.dirname, '..');
const buildDir = path.join(rootDir, 'data', 'build');
const outFile = path.join(rootDir, 'data', 'galgames.js');
const OTOME_FILE = path.join(rootDir, 'data', 'blocklist-otome.json');


// 乙女向主库黑名单：已确认的 Bangumi id，抓取时直接跳过
async function loadOtomeMainIds() {
  try {
    const data = JSON.parse(await readFile(OTOME_FILE, 'utf8'));
    return new Set((data.main || []).map((x) => String(x.i)).filter(Boolean));
  } catch {
    return new Set();
  }
}

// 原始标签可能是字符串或对象，统一取出名字再判断乙女
const tagName = (t) => (typeof t === 'string' ? t : String((t && (t.name || t.n)) || ''));
// 「伪乙女ゲーム」「非乙女」「乙女要素なし」这类是用户用来表示「不是乙女向」的标签，
// 直接按 /乙女/ 匹配会误杀（实测「火焰之纹章if 白夜王国」因此被整条丢掉）
const OTOME_NEGATED = /伪乙女|偽乙女|非乙女|乙女(?:要素)?な?し|not\s*otome|non-?otome|乙女向(?:け)?では(?:ない|無い)/i;
const isOtomeRaw = (rt) => Array.isArray(rt) && rt.some((t) => {
  const name = tagName(t);
  if (!/乙女|otome/i.test(name)) return false;
  return !OTOME_NEGATED.test(name);
});
const pad = (n) => String(n).padStart(2, '0');

// ---------- 题材补全用的 VNDB 标签（懒加载） ----------
//
// 题材要走三级回退，最后一档是 VNDB 官方标签。这两份文件加起来 1MB+，
// 只有真的出现「无题材」条目时才值得读，所以做成一次性懒加载。
let vndbTagCache = null;
async function vndbTagsFor(bgmId) {
  if (vndbTagCache === null) {
    vndbTagCache = { map: {}, tags: {} };
    try {
      const vRaw = await readFile(path.join(rootDir, 'data', 'vndb.js'), 'utf8');
      const m = JSON.parse(vRaw.match(/window\.GL_VNDB\s*=\s*(\{[\s\S]*\});/)[1]);
      vndbTagCache.map = m.map || {};
    } catch { /* 没有 VNDB 映射就跳过该档 */ }
    try {
      vndbTagCache.tags = JSON.parse(
        await readFile(path.join(buildDir, 'main-vndb-tags.json'), 'utf8'),
      );
    } catch { /* 没抓过 VNDB 标签就跳过该档 */ }
  }
  const hit = vndbTagCache.map[String(bgmId)];
  const vx = hit && hit.v;
  return (vx && vndbTagCache.tags[vx]) || [];
}

// ---------- 平台归一 ----------

// 先把 Xbox Series X/S 这类含斜杠的复合名替换成占位符，避免被拆分
const PROTECTED = [[/xbox\s*series\s*x\s*[/&＆]\s*s/gi, '\u0000XSX\u0000']];

const PLATFORM_MAP = new Map(Object.entries({
  pc: 'PC', windows: 'PC', win: 'PC', 'microsoft windows': 'PC', 'windows pc': 'PC', 'pc windows': 'PC',
  steam: 'PC', xp: 'PC', vista: 'PC',
  'windows 95': 'PC', 'windows 98': 'PC', 'windows 2000': 'PC', 'windows xp': 'PC',
  'windows vista': 'PC', 'windows 7': 'PC', 'windows 8': 'PC', 'windows 8.1': 'PC', 'windows 10': 'PC', 'windows 11': 'PC',
  playstation: 'PS', ps: 'PS', ps1: 'PS', 'playstation 1': 'PS', 'playstation one': 'PS',
  ps2: 'PS2', 'playstation 2': 'PS2', 'playstation2': 'PS2',
  ps3: 'PS3', 'playstation 3': 'PS3',
  ps4: 'PS4', 'playstation 4': 'PS4',
  ps5: 'PS5', 'playstation 5': 'PS5',
  psp: 'PSP', 'playstation portable': 'PSP',
  psv: 'PSV', 'ps vita': 'PSV', psvita: 'PSV', 'playstation vita': 'PSV',
  switch: 'Switch', swtich: 'Switch', 'nintendo switch': 'Switch', ns: 'Switch',
  'switch 2': 'Switch 2', 'nintendo switch 2': 'Switch 2',
  '3ds': '3DS', '3dsll': '3DS', '3ds ll': '3DS', 'nintendo 3ds': '3DS', 'new 3ds': '3DS',
  nds: 'NDS', ds: 'NDS', ndsi: 'NDS', dsi: 'NDS', 'nds lite': 'NDS', 'nintendo ds': 'NDS',
  wii: 'Wii', 'nintendo wii': 'Wii',
  'wii u': 'WiiU', wiiu: 'WiiU', 'nintendo wii u': 'WiiU',
  gc: 'GC', ngc: 'GC', gamecube: 'GC', 'nintendo gamecube': 'GC',
  xbox: 'Xbox', xbox360: 'Xbox 360', 'xbox 360': 'Xbox 360',
  'xbox one': 'Xbox One', xboxone: 'Xbox One',
  '\u0000xsx\u0000': 'Xbox Series X/S', 'xbox series': 'Xbox Series X/S',
  ios: 'iOS', iphone: 'iOS', ipad: 'iOS', ipados: 'iOS',
  android: 'Android', 安卓: 'Android',
  mac: 'macOS', 'mac os': 'macOS', macos: 'macOS', 'mac os x': 'macOS', 'os x': 'macOS',
  linux: 'Linux',
  dc: 'DC', dreamcast: 'DC', 'sega saturn': 'SS', saturn: 'SS', ss: 'SS',
  pce: 'PCE', 'pc engine': 'PCE',
  'playstation vr': 'PSVR', psvr: 'PSVR', 'steam vr': 'Steam VR',
  'playstationvita': 'PSV', 'psvita': 'PSV',
  me: 'PC', 'windows me': 'PC', 'windows nt': 'PC', nt: 'PC', 'windows phone': 'Windows Phone',
  'win 98': 'PC', 'win98': 'PC',
  'pc98': 'PC-98', 'pc-98': 'PC-98',
  'switch lite': 'Switch', 'nintendo switch lite': 'Switch',
  web: 'Web', browser: 'Web', 网页: 'Web', 浏览器: 'Web', ブラウザ: 'Web', 在線: 'Web', 'online game': 'Web',
}));

const JUNK_PLATFORM = new Set([
  '', 'all', '其他', '未知', '不详', '无', '未定', '待定', '-', '—', 'null', 'n/a', 'tba', '?', '/',
]);

// 去掉 ®™©、全角字母数字转半角、去掉括号内的说明（如「PC (Windows)」）
function cleanToken(raw) {
  let v = String(raw || '');
  v = v.replace(/[Ａ-Ｚａ-ｚ０-９＋]/g, (ch) => {
    if (ch === '＋') return '+';
    return String.fromCharCode(ch.charCodeAt(0) - 0xFEE0);
  });
  v = v.replace(/[®™©℗]/g, '');
  v = v.replace(/[（(][^）)]*[）)]/g, ' ');
  // 缓存里可能残留被分隔符拆坏的半截括号，直接截断 / 去掉
  v = v.replace(/[（(][^）)]*$/, ' ').replace(/[）)]/g, ' ');
  return v.replace(/\s+/g, ' ').trim();
}

function normalizePlatform(value) {
  let v = cleanToken(value);
  if (!v) return '';
  PROTECTED.forEach(([re, token]) => { v = v.replace(re, token); });
  const key = v.toLowerCase().replace(/\s+/g, ' ').trim();
  if (JUNK_PLATFORM.has(key)) return '';
  if (/^\d+$/.test(key)) return '';                          // 纯数字（由 / 拆分出的版本号碎片）
  if (/^[\d.]+$/.test(key)) return '';                       // 8.1 / 11 这类版本号
  if (/^\d+(\s*日本語版)?$/.test(key)) return '';             // 10 日本語版
  if (/^\d+用$/.test(key)) return '';                        // 98用
  if (PLATFORM_MAP.has(key)) return PLATFORM_MAP.get(key);
  // Windows 7/8/10、WindowsXP、Windows2000以降、Win 98、Window 10以上 等统一归 PC
  if (/^(win|windows|window)\s*\d/.test(key)) return 'PC';
  if (/^(microsoft\s*)?windows/.test(key)) return 'PC';
  // 3DS / 3DSLL / 3DS 3DSLL 等手写合并值
  if (/^3ds/.test(key)) return '3DS';
  if (/^nds/.test(key)) return 'NDS';
  if (/^nintendo\s*sw[ti]*ch$/.test(key)) return 'Switch';
  if (/^playstation\s*\d$/.test(key)) return 'PS' + key.slice(-1);
  if (/^ps\s*\d$/.test(key)) return 'PS' + key.slice(-1);
  return v;
}

// 把「平台」字段拆成原始碎片（写入桶缓存，供离线重算归一）
const PLATFORM_SPLIT = /[|、/／,，&＆+＋]|及|和/;

function platformPieces(infobox) {
  const out = [];
  const seen = new Set();
  infoValues(infobox, '平台').forEach((raw) => {
    // 先整体去括号，避免「PC (Windows 98/XP)」被斜杠拆成两半
    let v = cleanToken(raw);
    PROTECTED.forEach(([re, token]) => { v = v.replace(re, token); });
    v.split(PLATFORM_SPLIT).forEach((piece) => {
      const name = cleanToken(piece).replace(/\u0000XSX\u0000/g, 'Xbox Series X/S');
      if (!name || seen.has(name)) return;
      seen.add(name);
      out.push(name);
    });
  });
  return out;
}

function platformsFromPieces(pieces) {
  const out = [];
  const seen = new Set();
  (pieces || []).forEach((piece) => {
    const name = normalizePlatform(piece);
    if (!name || seen.has(name)) return;
    seen.add(name);
    out.push(name);
  });
  return out;
}

// ---------- infobox 取值 ----------

function infoValues(infobox, key) {
  const item = (infobox || []).find((x) => x && x.key === key);
  if (!item) return [];
  const raw = Array.isArray(item.value) ? item.value : [item.value];
  return raw
    .map((v) => (typeof v === 'string' ? v : (v && v.v) || ''))
    .map((v) => String(v).trim())
    .filter(Boolean);
}

// 按分隔符拆成数组（用于开发这类多值字段）
function splitValues(values, re = /[、，,]/) {
  const out = [];
  const seen = new Set();
  values.forEach((raw) => {
    String(raw).split(re).forEach((piece) => {
      const name = piece.trim();
      if (!name || name === '—' || seen.has(name)) return;
      seen.add(name);
      out.push(name);
    });
  });
  return out;
}

// 开发商名归一：去掉「株式会社」「Co., Ltd.」等公司后缀，便于按厂商聚合
const DEV_NOISE_HEAD = /^(株式会社|有限会社|合同会社|（株）|\(株\)|（有）|\(有\))\s*/;
const DEV_NOISE_TAIL = /\s*(co\.,?\s*ltd\.?|co\.,?\s*ltd|inc\.?|llc|ltd\.?|corporation|corp\.?|gmbh|株式会社|有限会社|合同会社)\s*$/i;

function normalizeDevName(raw) {
  let v = cleanToken(raw);
  v = v.replace(DEV_NOISE_HEAD, '').replace(DEV_NOISE_TAIL, '').trim();
  v = v.replace(/^[·・,，、.\s]+|[·・,，、.\s]+$/g, '');
  // 至少保留一个任意语言的字母或数字；纯符号视为无效
  if (!v || !/[\p{L}\p{N}]/u.test(v)) return '';
  return v;
}

function normalizeDevList(list) {
  const out = [];
  const seen = new Set();
  (list || []).forEach((raw) => {
    const name = normalizeDevName(raw);
    if (!name || seen.has(name)) return;
    seen.add(name);
    out.push(name);
  });
  return out;
}

// 多值字段用「、」连接成一个展示字符串
function joinValues(values) {
  return splitValues(values, /[、，,/／]/).join('、');
}

// ---------- 网络请求 ----------

let requestCount = 0;

async function requestPage(payload, offset) {
  const url = `${BASE}/v0/search/subjects?limit=${PAGE_SIZE}&offset=${offset}`;

  for (let attempt = 1; attempt <= 4; attempt += 1) {
    try {
      requestCount += 1;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'User-Agent': USER_AGENT },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(30000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } catch (err) {
      if (attempt === 4) throw err;
      const wait = attempt * 2000;
      console.warn(`    重试 ${attempt}/3：${err.message}，${wait}ms 后继续`);
      await sleep(wait);
    }
  }
}

// ---------- 数据压缩 ----------

function slim(item) {
  // rt / plr 只写入桶缓存，便于以后离线重算题材与平台归一；不会进入 galgames.js
  const tagNames = rawTagNames(item.meta_tags, item.tags);
  const votes = tagVotes(item.tags);
  const infobox = item.infobox || [];
  const pieces = platformPieces(infobox);
  const out = {
    i: item.id,
    n: item.name || '',
    cn: item.name_cn || infoValues(infobox, '中文名')[0] || '',
    d: item.date || '',
    s: item.rating?.score || 0,
    rk: item.rating?.rank || 0,
    h: item.collection?.collect || 0,
    img: item.images?.common || item.images?.large || '',
    py: initials(item.name_cn || infoValues(infobox, '中文名')[0] || item.name || ''),
    // 游戏类型先算出来：题材要据此抑制「百合 / 耽美」这类泛用关系标签
    gt: joinValues(infoValues(infobox, '游戏类型')),
    tg: [],
    pl: platformsFromPieces(pieces),
    plr: pieces,
    dev: splitValues(infoValues(infobox, '开发')),
    pub: joinValues(infoValues(infobox, '发行')),
    sc: joinValues(infoValues(infobox, '剧本')),
    ar: joinValues(infoValues(infobox, '原画')),
    mu: joinValues(infoValues(infobox, '音乐')),
    ns: Boolean(item.nsfw),
    rt: tagNames,
    gc: votes.galgame,
    wc: votes.whitelist,
  };
  if (!out.pl.length) delete out.pl;
  if (!out.dev.length) delete out.dev;
  // 题材在此统一生成：先按标签映射，再按游戏类型抑制泛用关系标签（百合 / 耽美）
  out.tg = suppressRelationalGenres(
    genreIdsFromNames(tagNames),
    out.gt,
    out.cn || out.n || '',
  );
  return out;
}

// ---------- 桶与抓取 ----------

function buildBuckets(tag) {
  const list = [];
  // 1980 年之前的老作品单独一桶
  list.push({ key: 'pre1980', label: '1980 前', filter: { type: [4], tag: [tag], air_date: ['<1980-01-01'] } });
  for (let year = START_YEAR; year <= END_YEAR; year += 1) {
    list.push({
      key: String(year),
      label: `${year}`,
      filter: { type: [4], tag: [tag], air_date: [`>=${year}-01-01`, `<${year + 1}-01-01`] },
    });
  }
  return list;
}

// 兜底桶：不带日期过滤，按不同排序各取前 1000 条，补上没有发售日的条目
function buildFillBuckets(tag) {
  return ['heat', 'rank', 'score'].map((sort) => ({
    key: `fill-${sort}`,
    label: `兜底 ${sort}`,
    sort,
    filter: { type: [4], tag: [tag] },
  }));
}

async function exists(file) {
  try {
    await access(file);
    return true;
  } catch {
    return false;
  }
}

async function crawlBucket(bucket, cacheKey) {
  const items = [];
  let offset = 0;
  let expected = null;

  while (offset < OFFSET_LIMIT) {
    const payload = { keyword: '', sort: bucket.sort || 'heat', filter: bucket.filter };
    const data = await requestPage(payload, offset);
    // 上游声明 total 时以它为完整性基准（镜像 offset 上限 1000，按上限截断）。
    if (data && Number.isFinite(Number(data.total))) {
      expected = Math.min(Number(data.total), OFFSET_LIMIT);
    }
    const page = data?.data || [];
    page.forEach((raw) => items.push(slim(raw)));
    offset += page.length;
    if (page.length < PAGE_SIZE) {
      // 200 + 空/短页但 total 说还有更多：这是截断，不是「本桶只有这么多」。
      // 必须抛错交给调用方的按桶 fail-closed，否则本次主库会静默少一整桶。
      if (expected != null && offset < expected) {
        throw new Error(`分页被截断：已取 ${offset} / total ${expected}`);
      }
      break;
    }
    await sleep(DELAY_MS);
  }

  // 空响应不能落缓存：镜像返回 200 + 空体/畸形体时，data?.data 退化成 []，
  // 写下的空桶会被之后所有增量运行命中并复用，该桶的作品在手动 --refresh 前静默消失。
  // 只有 total 确实为 0 才算合法空桶；total>0 却一条没拿到已在上面按截断抛错。
  if (!items.length) {
    if (expected != null && expected > 0) throw new Error(`空响应但 total ${expected}`);
    return 0;
  }

  await writeFileAtomic(path.join(buildDir, `${cacheKey}.json`), JSON.stringify(items), 'utf8');
  return items.length;
}

// 跨标签同 id 合并：保留先到的条目，补齐缺失字段
function mergeEntry(prev, next) {
  const out = { ...prev };
  ['pl', 'dev', 'pub', 'sc', 'ar', 'mu', 'gt'].forEach((k) => {
    const missing = out[k] == null || (Array.isArray(out[k]) && !out[k].length) || out[k] === '';
    if (missing && next[k] != null) out[k] = next[k];
  });
  ['d', 'img', 's', 'cn', 'n'].forEach((k) => {
    if (!out[k] && next[k]) out[k] = next[k];
  });
  return out;
}

async function main() {
  await mkdir(buildDir, { recursive: true });

  if (REFRESH && await exists(buildDir)) {
    // 只清本脚本的桶缓存（<slug>-<key>.json）。data/build 是多个脚本共用的：
    // 无差别删 *.json 会连带删掉 vndb-map / ymgal-map / vndb-titles / main-vndb-tags 等，
    // 而本次重建马上要读 main-vndb-tags.json，删了会让 VNDB 题材回退整档失效。
    const own = new Set();
    for (const tag of TAGS) {
      const slug = tagSlug(tag);
      [...buildBuckets(tag), ...buildFillBuckets(tag)].forEach((b) => own.add(`${slug}-${b.key}.json`));
    }
    let removed = 0;
    for (const f of await readdir(buildDir)) {
      if (own.has(f)) { await unlink(path.join(buildDir, f)); removed += 1; }
    }
    console.log(`已清空本脚本桶缓存 ${removed} 个`);
  }

  const byId = new Map();
  const otomeMain = await loadOtomeMainIds();
  let fetched = 0;
  let thresholdSkipped = 0;
  // 桶抓取失败且无旧缓存可回退的个数：--refresh 会先删光本脚本桶缓存，
  // 单个年份桶通常只占全库 3–7%，全局 10% 缩水保护拦不住，必须单独 fail-closed。
  let bucketFailed = 0;

  for (const tag of TAGS) {
    const slug = tagSlug(tag);
    const buckets = buildBuckets(tag);
    const fills = buildFillBuckets(tag);

    console.log(`[${tag}] 计划抓取 ${buckets.length} 个年份桶 + ${fills.length} 个兜底桶`);

    const run = async (list) => {
      for (const bucket of list) {
        const cacheKey = `${slug}-${bucket.key}`;
        const cacheFile = path.join(buildDir, `${cacheKey}.json`);
        let items;

        if (!REFRESH && await exists(cacheFile)) {
          items = JSON.parse(await readFile(cacheFile, 'utf8'));
        } else {
          try {
            const count = await crawlBucket(bucket, cacheKey);
            if (count === 0) {
              // 请求成功但零结果（如 pre1980 桶、冷门标签早年无作品）是合法空桶：
              // 不落缓存是有意的（避免空缓存被复用），但绝不能当成抓取失败。
              items = [];
              console.log(`[${cacheKey}] 抓取 0 条（空桶，不落缓存）`);
            } else {
              items = JSON.parse(await readFile(cacheFile, 'utf8'));
              fetched += 1;
              console.log(`[${cacheKey}] 抓取 ${count} 条`);
            }
          } catch (err) {
            console.error(`[${cacheKey}] 失败：${err.message}`);
            if (await exists(cacheFile)) {
              items = JSON.parse(await readFile(cacheFile, 'utf8'));
              console.warn(`    ${cacheKey} 使用旧缓存`);
            } else {
              bucketFailed += 1;
              continue;
            }
          }
          await sleep(DELAY_MS);
        }

        for (const item of items) {
          if (!item || !Number.isInteger(item.i)) continue;
          // 乙女向是明确排除项：黑名单 id 与原始标签双重拦截
          if (otomeMain.has(String(item.i)) || isOtomeRaw(item.rt)) continue;
          // 标签票数门槛：仅对新缓存（含 gc/wc）生效，老缓存不追溯过滤
          const hasVotes = Number.isFinite(item.gc) || Number.isFinite(item.wc);
          if (hasVotes && Number(item.gc || 0) < 3 && Number(item.wc || 0) < 1) {
            thresholdSkipped += 1;
            continue;
          }
          // 方向是日系 galgame：明确标为欧美作品的条目不收
          if (Array.isArray(item.rt) && item.rt.some((t) => /^(欧美|欧美系)$/.test(String(t)))) continue;

          // 有原始平台碎片时按最新归一遍，调整映射后无需重新联网
          const { rt, plr, gc, wc, ...rest } = item;
          if (Array.isArray(plr) && plr.length) rest.pl = platformsFromPieces(plr);
          if (Array.isArray(rest.pl) && !rest.pl.length) delete rest.pl;

          // 有原始标签时按最新映射重算题材；映射出乙女也跳过
          // 同样按游戏类型抑制泛用关系标签（百合 / 耽美），与首次抓取口径一致
          let tg = suppressRelationalGenres(
            rt ? genreIdsFromNames(rt) : (rest.tg || []),
            rest.gt || '',
            rest.cn || rest.n || '',
          );
          // 标签映射不出题材时走三级回退（gt 关键词 -> VNDB 标签）。
          // 这一步以前散在 enrich-main-genres-keywords / enrich-main-genres 两个脚本里，
          // 重建时必然被本脚本覆盖，导致题材覆盖从 75% 掉到 57%。现在内联，重建即完整。
          if (!tg.length) {
            tg = fillGenres({
              tagNames: tagNamesOf(rt),
              gameType: rest.gt || '',
              vndbTags: await vndbTagsFor(rest.i),
              title: rest.cn || rest.n || '',
            });
          }
          if (tg.includes('oto')) continue;
          if (tg.length) rest.tg = tg;
          else delete rest.tg;

          // 开发商名归一，改规则后可直接离线重算
          if (Array.isArray(rest.dev)) rest.dev = normalizeDevList(rest.dev);
          if (Array.isArray(rest.dev) && !rest.dev.length) delete rest.dev;

          const prev = byId.get(rest.i);
          byId.set(rest.i, prev ? mergeEntry(prev, rest) : rest);
        }
      }
    };

    await run(buckets);
    await run(fills);
  }

  // 保留白名单：当前 TAGS 抓不到、但人工确认是 galgame 的条目（如早期 ADV 标签时代的真 galgame）。
  // 数据从 build 缓存里按 id 取回，重建时保留，避免每次重抓把它们静默丢掉。
  const kept = [];
  try {
    const keepRaw = await readFile(path.join(rootDir, 'data', 'keep-main.json'), 'utf8');
    const keepItems = JSON.parse(keepRaw).items || [];
    if (keepItems.length) {
      const want = new Set(keepItems.map((x) => String(x.i)));
      const found = new Map();
      const { readdirSync } = await import('node:fs');
      for (const f of readdirSync(buildDir)) {
        if (!f.endsWith('.json') || found.size === want.size) continue;
        let arr;
        try { arr = JSON.parse(await readFile(path.join(buildDir, f), 'utf8')); } catch { continue; }
        if (!Array.isArray(arr)) continue;
        for (const x of arr) {
          const key = String(x && x.i);
          if (!want.has(key) || found.has(key)) continue;
          found.set(key, x);
        }
      }
      for (const [key, item] of found) {
        if (byId.has(Number(key))) continue;  // 正常抓到的不重复加
        // 与主流程同一套字段整理：剔缓存字段、重算平台与题材
        const { rt, plr, gc, wc, ...rest } = item;
        if (Array.isArray(plr) && plr.length) rest.pl = platformsFromPieces(plr);
        if (Array.isArray(rest.pl) && !rest.pl.length) delete rest.pl;
        const tg = suppressRelationalGenres(
          rt ? genreIdsFromNames(rt) : (rest.tg || []),
          rest.gt || '',
          rest.cn || rest.n || '',
        );
        const finalTg = tg.length ? tg : fillGenres({
          tagNames: tagNamesOf(rt),
          gameType: rest.gt || '',
          vndbTags: await vndbTagsFor(rest.i),
          title: rest.cn || rest.n || '',
        });
        if (finalTg.length) rest.tg = finalTg;
        else delete rest.tg;
        if (Array.isArray(rest.dev)) rest.dev = normalizeDevList(rest.dev);
        if (Array.isArray(rest.dev) && !rest.dev.length) delete rest.dev;
        byId.set(Number(key), rest);
        kept.push(rest);
      }
      console.log(`保留白名单：${keepItems.length} 条，从缓存恢复 ${kept.length} 条`);
      // 白名单只有 3 条（0.15%），丢了也不会触发 10% 缩水保护，必须单独校验：
      // build 缓存被清空（全新 clone / --refresh 前清理）时宁可不写主库，也不能静默丢掉。
      const missing = [...want].filter((k) => !found.has(k) && !byId.has(Number(k)));
      if (missing.length) {
        // 缓存里找不到时先从现有主库按 id 取回：白名单条目本来就在主库里。
        // 只告警不恢复的话，clean clone / --refresh 会静默删掉这 3 条，
        // 0.15% 的缩水不触发全局 10% 保护，而 keep-main.json 只存 id/title，无法重建完整记录。
        let recovered = 0;
        try {
          const prevRaw = await readFile(outFile, 'utf8');
          const mData = prevRaw.match(/window\.GL_DATA\s*=\s*(\[[\s\S]*\]);/);
          const prevItems = mData ? JSON.parse(mData[1]) : [];
          const prevById = new Map((Array.isArray(prevItems) ? prevItems : []).map((x) => [String(x.i), x]));
          missing.forEach((id) => {
            const rec = prevById.get(id);
            if (!rec || byId.has(Number(id))) return;
            byId.set(Number(id), rec);
            recovered += 1;
          });
          if (recovered) console.log(`保留白名单：从现有主库恢复 ${recovered} 条`);
        } catch (err) {
          console.warn(`保留白名单：主库回读失败（${err.message}）`);
        }
        const still = missing.filter((k) => !byId.has(Number(k)));
        if (still.length) {
          // 连主库都没有（真·全新环境）：仍然告警并以非 0 退出，但没有可恢复的来源。
          console.error(`保留白名单缺失 ${still.length} 条（build 缓存与主库都没有）：${still.slice(0, 5).join(', ')}`);
          process.exitCode = 1;
        }
      }
    }
  } catch (err) {
    // keep-main.json 是仓库必备文件：只有 ENOENT 静默，解析错误/恢复不完整必须抛出。
    if (err.code !== 'ENOENT') throw err;
  }

  const all = [...byId.values()].filter((x) => !otomeMain.has(String(x.i)) && !(x.tg || []).includes('oto'));

  // 重建前先体检快照：本次重建会整份重写 galgames.js，补全字段只能从快照叠回来。
  // 快照若落后于「重建前的主库」，那些比快照新的字段会在下面被静默抹掉。
  // 这里只告警不阻断——重建本身是合法操作（要收新条目），阻断会把流程卡死；
  // 但必须让风险显式可见，而不是像 v2.31.0 那样丢了 877 条别名还没人知道。
  try {
    const prevRaw = await readFile(path.join(rootDir, 'data', 'galgames.js'), 'utf8');
    const prev = JSON.parse(prevRaw.match(/window\.GL_DATA\s*=\s*(\[[\s\S]*\]);/)[1]);
    const snapPeek = JSON.parse(await readFile(path.join(rootDir, 'data', 'enrich-main.json'), 'utf8'));
    const peekItems = snapPeek.items || {};
    const peekFields = Array.isArray(snapPeek.fields) && snapPeek.fields.length
      ? snapPeek.fields
      : ['al', 'dev', 'sc', 'ar', 'mu', 'tg'];
    const hasVal = (v) => (Array.isArray(v) ? v.length > 0 : v !== undefined && v !== null && String(v).trim() !== '');
    let atRisk = 0;
    const samples = [];
    for (const x of prev) {
      const rec = peekItems[String(x.i)];
      const filled = peekFields.filter((f) => hasVal(x[f]));
      if (!filled.length) continue;
      if (!rec) {
        atRisk += filled.length;
        if (samples.length < 3) samples.push(`${x.i}:${filled.join('/')}`);
        continue;
      }
      for (const f of filled) {
        if (hasVal(rec[f])) continue;
        atRisk += 1;
        if (samples.length < 3) samples.push(`${x.i}:${f}`);
      }
    }
    if (atRisk > 0) {
      console.log('');
      console.log('  ⚠ 补全快照落后于当前主库：本次重建将丢失 ' + atRisk + ' 处补全字段');
      console.log('    示例：' + samples.join('  '));
      console.log('    建议：先 Ctrl+C 中止，运行 npm run snapshot-enrich -- --apply，再重建');
      console.log('    继续执行中（重建会补上新条目，但上述字段无法恢复）…');
      console.log('');
    } else {
      console.log('补全快照体检：与当前主库一致，重建不会丢字段');
    }
  } catch { /* 首次重建（无旧主库）或快照缺失：跳过体检 */ }
  all.sort((a, b) => (a.d < b.d ? 1 : a.d > b.d ? -1 : 0));

  // 叠加补全成果：别名 / 开发商 / 剧本 / 原画 / 音乐这些字段靠 enrich 类脚本补充，
  // 抓取桶里根本没有。不叠加的话每次重建都会把它们抹掉 —— 实测一次重建丢过
  // 别名 877 条、音乐 305 条、原画 224 条、剧本 187 条、开发商 247 条。
  // 快照由 scripts/snapshot-enrich.mjs 从当前主库抽出来，补完记得刷新。
  let enrichApplied = 0;
  try {
    const snap = JSON.parse(await readFile(path.join(rootDir, 'data', 'enrich-main.json'), 'utf8'));
    const items = snap.items || {};
    const fields = Array.isArray(snap.fields) && snap.fields.length
      ? snap.fields
      : ['cn', 'al', 'dev', 'sc', 'ar', 'mu'];
    for (const x of all) {
      const rec = items[String(x.i)];
      if (!rec) continue;
      let touched = false;
      for (const f of fields) {
        let v = rec[f];
        if (v === undefined || v === null) continue;
        if (Array.isArray(v) && !v.length) continue;
        if (typeof v === 'string' && !v.trim()) continue;
        // 抓取侧已经算出值时不覆盖：那是本次真实抓到的，比快照新
        const cur = x[f];
        const hasCur = Array.isArray(cur) ? cur.length > 0 : (cur !== undefined && cur !== null && String(cur).trim() !== '');
        if (hasCur) continue;
        // 快照里的题材是历史值，可能带着已修掉的误标（如 RPG 类被标成百合）。
        // 搬回来之前必须过一遍抑制，否则重建等于把修正成果再撤销一次。
        if (f === 'tg') {
          v = suppressRelationalGenres(v, x.gt || '', x.cn || x.n || '');
          if (!v.length) continue;
        }
        x[f] = v;
        touched = true;
      }
      if (touched) enrichApplied += 1;
    }
    console.log(`补全快照：${Object.keys(items).length} 条，实际补回 ${enrichApplied} 条`);
  } catch { /* 快照可选：首次跑或还没生成时跳过 */ }

  // py 统一按现行规则重算：桶缓存里的 py 是旧版本脚本算的（假名标题被 KANA 守卫
  // 清空之前留下的碎片值），直接沿用会让「重建」与 build-pinyin 的结果互相打架。
  // 放在快照叠加之后，因为补全能补出 cn，而 py 依赖 cn。
  let pyFixed = 0;
  all.forEach((x) => {
    const py = initials(x.cn || x.n);
    if (x.py !== py) { x.py = py; pyFixed += 1; }
  });
  if (pyFixed) console.log(`拼音按现行规则重算：${pyFixed} 条与缓存值不同`);

  // 主库非 gal 标记：只加 k="off"，不删条目，保证重抓后仍默认隐藏
  let nonGal = new Set();
  try {
    const blockRaw = await readFile(path.join(rootDir, 'data', 'blocklist-main.json'), 'utf8');
    nonGal = new Set((JSON.parse(blockRaw).items || []).map((x) => Number(x.i)).filter(Boolean));
  } catch { /* 黑名单可选 */ }
  let nonGalMarked = 0;
  if (nonGal.size) {
    all.forEach((x) => {
      if (nonGal.has(Number(x.i))) {
        x.k = 'off';
        nonGalMarked += 1;
      }
    });
  }

  // 先读现有文件：缩水保护、无变化跳过、以及 meta 里的补全来源字段（genreFilled /
  // bgmDetailFilled / ymDevFilled 等由 enrich 脚本写入）都要用到。重建只负责抓取侧的
  // 元信息，整份重写会把那些来源字段一起抹掉——和 v2.31.0 丢补全字段是同一类问题。
  let prevCount = 0;
  let prevData = null;
  let prevMeta = null;
  if (await exists(outFile)) {
    try {
      const prevRaw = await readFile(outFile, 'utf8');
      const mData = prevRaw.match(/window\.GL_DATA\s*=\s*(\[[\s\S]*\]);/);
      const mMeta = prevRaw.match(/window\.GL_META\s*=\s*(\{[\s\S]*?\});/);
      prevData = mData ? JSON.parse(mData[1]) : null;
      prevMeta = mMeta ? JSON.parse(mMeta[1]) : null;
      if (!Array.isArray(prevData)) throw new Error('GL_DATA 解析结果不是数组');
      prevCount = prevData.length;
    } catch (err) {
      // 主库存在却读不出来（多为上次写盘被中断留下截断文件）：不能当成「首次生成」继续。
      // 否则 prevCount=0 让缩水保护失效，一次不完整抓取就能直接覆盖。
      throw new Error(`现有主库不可读（${err.message}）；请先恢复 data/galgames.js 再重跑`);
    }
  }

  if (bucketFailed > 0) {
    // 缺桶主库会比正常数据少一整年的条目，而比例可能不足 10%：直接中止，不写盘。
    throw new Error(`${bucketFailed} 个桶抓取失败且无旧缓存，本次不写主库（先修复网络/限流后重跑）`);
  }

  const dates = all.map((x) => x.d).filter(Boolean).sort();
  const meta = {
    ...(prevMeta || {}),
    generatedAt: new Date().toISOString(),
    count: all.length,
    minDate: dates[0] || '',
    maxDate: dates[dates.length - 1] || '',
    nonGalMarked,
    thresholdSkipped,
  };

  // 缩水保护：桶抓取失败 / 上游分页截断都会让重建结果变小，而写完即覆盖主库（补全字段靠快照叠回）。
  // 无变化不写盘：缓存全命中的例行重跑除 generatedAt 外都不该变，否则每次都制造假 diff、逼着升 SW。
  // 比较必须与键顺序无关：快照回灌会在条目末尾追加缺失字段（如 tg），字段值相同但 JSON 顺序不同，
  // 直接 stringify 比较会误判成「有变化」并重写整份文件（2026-12-02 实测 1 条即触发）。
  if (shrinkBlocked('主库', prevCount, all.length, FORCE)) {
    process.exitCode = 1; // 拒写不等于成功：CI/外层脚本要能看出这次没有写盘
    return;
  }
  const canon = (v) => JSON.stringify(v, (k, val) => (
    val && typeof val === 'object' && !Array.isArray(val)
      ? Object.fromEntries(Object.keys(val).sort().map((kk) => [kk, val[kk]]))
      : val
  ));
  if (prevData) {
    const strip = (m) => { const o = { ...(m || {}) }; delete o.generatedAt; return o; };
    if (canon(prevData) === canon(all) &&
        canon(strip(prevMeta)) === canon(strip(meta))) {
      console.log(`主库无变化，未写入（${all.length} 条）`);
      return;
    }
  }
  const content = `// 由 scripts/fetch-games.mjs 生成，请勿手动修改\nwindow.GL_META = ${JSON.stringify(meta)};\nwindow.GL_DATA = ${JSON.stringify(all)};\n`;
  await writeFileAtomic(outFile, content, 'utf8');

  console.log(`完成：网络请求 ${requestCount} 次，本次新抓 ${fetched} 个桶，共 ${all.length} 条（非 gal 标记 ${nonGalMarked} 条，票数门槛跳过 ${thresholdSkipped} 条）`);
  console.log(`日期范围：${meta.minDate} ~ ${meta.maxDate}`);
  console.log(`输出：${outFile}`);
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
