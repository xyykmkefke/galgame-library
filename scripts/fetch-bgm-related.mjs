// 以主库条目为种子，遍历 Bangumi 关联条目，补同系列 / 前传续作 / 外传等日系 galgame
// 用法：
//   node scripts/fetch-bgm-related.mjs                 默认 500 个种子、最多补 500 条
//   node scripts/fetch-bgm-related.mjs --seeds=800 --limit=800
//
// 只收 type=4（游戏）、且日期 / 评分 / 封面 / 开发商 / 平台 / 题材齐全的条目；
// 已存在于主库的 id 与标题全部跳过。输出 data/bgm-extra.js，页面运行时并入全库。

import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { initials } from './build-pinyin.mjs';
import { genreIdsFromNames, rawTagNames } from './genres.mjs';
import { titleKey } from './text-key.mjs';
import { parseWindow } from './window-data.mjs';
import { sleep, writeFileAtomic } from './util.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const OUT_FILE = path.join(ROOT, 'data', 'bgm-extra.js');
const OTOME_FILE = path.join(ROOT, 'data', 'blocklist-otome.json');
const BASE = 'https://bgmapi.anibt.net';
const UA = 'yuc-galgame-list/1.0';
const SEEDS = Number((process.argv.find((a) => a.startsWith('--seeds=')) || '').slice(8)) || (process.argv.includes('--scan') ? 100000 : 500);
const LIMIT = Number((process.argv.find((a) => a.startsWith('--limit=')) || '').slice(8)) || 500;
const SCAN = process.argv.includes('--scan');
const FROM_SCAN = process.argv.includes('--from-scan');
const REFRESH_SCAN = process.argv.includes('--refresh');
const HEADS_CACHE = path.join(ROOT, 'data', 'build', 'bgm-related-heads.json');
const DETAILS_CACHE = path.join(ROOT, 'data', 'build', 'bgm-related-details.json');
const SCAN_OUT = path.join(ROOT, 'data', 'build', 'bgm-related-scan.json');
const CONCURRENCY = Number((process.argv.find((a) => a.startsWith('--concurrency=')) || '').slice(14)) || 4;
const FORCE = process.argv.includes('--force');
const DRY = process.argv.includes('--dry-run') || process.argv.includes('--dry');
const DELAY_MS = 250;
// 未知 -- 参数直接报错：此前 --dry-run 会被静默忽略并真实写盘。
const KNOWN_ARGS = new Set(['--scan', '--from-scan', '--refresh', '--force', '--dry-run', '--dry', '--seeds', '--limit', '--concurrency']);
process.argv.slice(2).forEach((a) => {
  if (!a.startsWith('--')) return;
  const name = a.split('=')[0];
  if (!KNOWN_ARGS.has(name)) { console.error('未知参数：' + name); process.exit(2); }
});


// 关联条目里混有同系列 RPG / ACT / 手游，必须按类型与恋爱标签双重过滤
const GT_ALLOW = /ADV|AVG|アドベンチャー|ノベル|ビジュアルノベル|Visual Novel|视觉小说/i;
const GT_REJECT = /RPG|ACT|アクション|STG|MUG|FPS|TPS|FTG|SLG|SIM|TCG|RAC|SPG|パズル|PUZ|格闘|シューティング|レース|スポーツ|シミュレーション|育成|塔防|麻将|麻雀|カード|养成|卡牌|竞技|音游|リズム|ボードゲーム|放置|Roguelike|Deckbuilder|サバイバル|ホラー|恐怖|動作|动作|射击|格斗|策略|模拟|体育|竞速|法庭|大法廷|推理|裁判|バトル|対戦|对战|桌面伴侣|换装|開放世界|开放世界|Open World|着せ替え/i;
const GT_ROMANCE = /恋愛|恋爱|ギャル|エロゲ|BL|ボーイズラブ/i;

function isGalLike(item) {
  const gt = item.gt || '';
  const tg = item.tg || [];
  if (tg.includes('oto')) return false;
  if (!GT_ALLOW.test(gt) || GT_REJECT.test(gt)) return false;
  return tg.includes('rom') || tg.includes('bl') || GT_ROMANCE.test(gt);
}

// --scan 用：把拒绝原因拆开，便于评估放宽哪一条最划算
function classify(item, otomeBgm) {
  const tg = item.tg || [];
  if (otomeBgm.has(String(item.i)) || tg.includes('oto')) return 'otome';
  const missing = [];
  if (!item.d) missing.push('date');
  if (!item.img) missing.push('cover');
  if (!item.dev) missing.push('dev');
  if (!item.pl) missing.push('platform');
  if (missing.length) return 'missing:' + missing.join('+');
  const gt = item.gt || '';
  if (!GT_ALLOW.test(gt)) return 'gt-not-adv';
  if (GT_REJECT.test(gt)) return 'gt-reject';
  if (tg.includes('rom') || tg.includes('bl') || GT_ROMANCE.test(gt)) return 'accept';
  return 'no-romance-tag';
}

// 固定并发池：Bangumi 镜像单请求约 2s，串行 500 条太慢
async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const i = next;
      next += 1;
      out[i] = await fn(items[i], i);
      await sleep(DELAY_MS);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

// ---------- 标题归一 ----------
function addKeys(set, value) {
  const full = titleKey(value);
  if (full) set.add(full);
  const head = titleKey(String(value || '').split(/[~～〜:：\-—–]/)[0]);
  if (head && head.length >= 2) set.add(head);
}

// ---------- infobox 与平台 ----------
function infoValues(infobox, key) {
  const item = (infobox || []).find((x) => x && x.key === key);
  if (!item) return [];
  const raw = Array.isArray(item.value) ? item.value : [item.value];
  return raw
    .map((v) => (typeof v === 'string' ? v : (v && v.v) || ''))
    .map((v) => String(v).trim())
    .filter(Boolean);
}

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

const DEV_NOISE_HEAD = /^(株式会社|有限会社|合同会社|（株）|\(株\)|（有）|\(有\))\s*/;
const DEV_NOISE_TAIL = /\s*(co\.,?\s*ltd\.?|inc\.?|llc|ltd\.?|corporation|corp\.?|gmbh|株式会社|有限会社|合同会社)\s*$/i;

function normalizeDevName(raw) {
  let v = String(raw || '').replace(/[（(][^）)]*[）)]/g, ' ').replace(/\s+/g, ' ').trim();
  v = v.replace(DEV_NOISE_HEAD, '').replace(DEV_NOISE_TAIL, '').trim();
  v = v.replace(/^[·・,，、.\s]+|[·・,，、.\s]+$/g, '');
  return v && /[\p{L}\p{N}]/u.test(v) ? v : '';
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

const PLATFORM_MAP = new Map(Object.entries({
  pc: 'PC', windows: 'PC', win: 'PC', steam: 'PC', 'microsoft windows': 'PC',
  ps: 'PS', ps1: 'PS', playstation: 'PS', ps2: 'PS2', ps3: 'PS3', ps4: 'PS4', ps5: 'PS5',
  psp: 'PSP', psv: 'PSV', psvita: 'PSV', 'ps vita': 'PSV',
  switch: 'Switch', ns: 'Switch', 'nintendo switch': 'Switch',
  'switch 2': 'Switch 2', 'nintendo switch 2': 'Switch 2',
  nds: 'NDS', ds: 'NDS', 'nintendo ds': 'NDS',
  '3ds': '3DS', 'nintendo 3ds': '3DS', wii: 'Wii', wiiu: 'WiiU', 'wii u': 'WiiU',
  gc: 'GC', gamecube: 'GC', xbox: 'Xbox', xbox360: 'Xbox 360', 'xbox 360': 'Xbox 360',
  'xbox one': 'Xbox One', 'xbox series x/s': 'Xbox Series X/S', xsx: 'Xbox Series X/S',
  ios: 'iOS', iphone: 'iOS', ipad: 'iOS', android: 'Android', 安卓: 'Android',
  mac: 'macOS', macos: 'macOS', linux: 'Linux', web: 'Web', 浏览器: 'Web',
  dc: 'DC', ss: 'SS', 'sega saturn': 'SS', pce: 'PCE', 'pc engine': 'PCE',
  'pc-98': 'PC-98', pc98: 'PC-98',
}));
const JUNK_PLATFORM = new Set(['', 'all', '其他', '未知', '不详', '无', '未定', '待定', '-', '—', 'n/a', 'tba', '?']);

function normalizePlatform(raw) {
  let v = String(raw || '').replace(/[®™©]/g, '').replace(/[（(][^）)]*[）)]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!v) return '';
  const key = v.toLowerCase().trim();
  if (JUNK_PLATFORM.has(key) || /^\d+$/.test(key)) return '';
  if (PLATFORM_MAP.has(key)) return PLATFORM_MAP.get(key);
  if (/^(win|windows|window)\s*\d/.test(key)) return 'PC';
  if (/^ps\s*\d$/.test(key)) return 'PS' + key.slice(-1);
  return v;
}

function platformsFromPieces(pieces) {
  const out = [];
  (pieces || []).forEach((piece) => {
    const name = normalizePlatform(piece);
    if (name && out.indexOf(name) < 0) out.push(name);
  });
  return out;
}

function platformPieces(infobox) {
  const out = [];
  infoValues(infobox, '平台').forEach((raw) => {
    String(raw).split(/[|、/／,，&＆+＋]|及|和/).forEach((piece) => {
      const v = piece.trim();
      if (v && out.indexOf(v) < 0) out.push(v);
    });
  });
  return out;
}

function joinValues(values) {
  return splitValues(values, /[、，,/／]/).join('、');
}

// ---------- 网络 ----------
async function getJson(pathname) {
  for (let attempt = 1; attempt <= 4; attempt += 1) {
    try {
      const res = await fetch(BASE + pathname, {
        headers: { Accept: 'application/json', 'User-Agent': UA },
        signal: AbortSignal.timeout(30000),
      });
      if (res.status === 404) return null;
      // 429 需要 60s 级冷却：固定 2/4/6s 的短退避撑不过镜像的限流窗口，
      // 批量扫描会成批落到 fetch-failed，而失败条目只是不进 list、缩水 <10% 时不被拦。
      if (res.status === 429) {
        if (attempt === 4) throw new Error('HTTP 429（重试耗尽）');
        console.warn('    限流，等待 60s');
        await sleep(60000);
        continue;
      }
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return await res.json();
    } catch (err) {
      if (attempt === 4) throw err;
      const wait = attempt * 2000;
      console.warn(`    重试 ${attempt}/3：${err.message}，${wait}ms 后继续`);
      await sleep(wait);
    }
  }
  return null;
}

function slim(item) {
  const infobox = item.infobox || [];
  const pieces = platformPieces(infobox);
  const tagNames = rawTagNames(item.meta_tags, item.tags);
  const cn = item.name_cn || infoValues(infobox, '中文名')[0] || '';
  const out = {
    i: item.id,
    n: item.name || '',
    cn,
    d: item.date || '',
    s: item.rating?.score || 0,
    rk: item.rating?.rank || 0,
    h: item.collection?.collect || 0,
    img: item.images?.common || item.images?.large || '',
    py: initials(cn || item.name || ''),
    tg: genreIdsFromNames(tagNames),
    pl: platformsFromPieces(pieces),
    dev: normalizeDevList(splitValues(infoValues(infobox, '开发'))),
    pub: joinValues(infoValues(infobox, '发行')),
    sc: joinValues(infoValues(infobox, '剧本')),
    ar: joinValues(infoValues(infobox, '原画')),
    mu: joinValues(infoValues(infobox, '音乐')),
    gt: joinValues(infoValues(infobox, '游戏类型')),
    ns: Boolean(item.nsfw),
    bg: 1,
  };
  if (!out.tg.length) delete out.tg;
  if (!out.pl.length) delete out.pl;
  if (!out.dev.length) delete out.dev;
  return out;
}

// 列表与 meta（除生成时间外）都没变就不写盘：例行重跑不该制造 diff 与 SW 升级
async function writeIfChanged(list, meta) {
  const strip = (m) => { const o = { ...(m || {}) }; delete o.generatedAt; return o; };
  let prev = null;
  try {
    const prevRaw = await readFile(OUT_FILE, 'utf8');
    const m = prevRaw.match(/window\.GL_BGM_EXTRA\s*=\s*(\{[\s\S]*\});/);
    if (!m) throw new Error('缺少 window.GL_BGM_EXTRA 赋值');
    prev = JSON.parse(m[1]);
    if (JSON.stringify(prev.list) === JSON.stringify(list) &&
        JSON.stringify(strip(prev.meta)) === JSON.stringify(strip(meta))) {
      return false;
    }
  } catch (err) {
    // 只有文件不存在能当首次生成。解析失败若也放行，prev=null 会跳过下面的缩水保护，
    // 用本次（可能被截断的）结果覆盖原文件。
    if (err.code !== 'ENOENT') throw new Error(`现有 ${OUT_FILE} 不可读，拒绝覆盖：${err.message}`);
  }
  // 缩水保护：默认只扫 500 个种子，而上一次全量是 --scan（1968）。不带 --scan 的例行重跑会把
  // 「没被扫到的种子带来的条目」整批丢掉——实测一次把关联库 20 条缩到 8 条，check-data 的
  // 10 条下限只是兜底、拦不住。种子变少或条数掉 ≥10% 一律拒写；确认要覆盖加 --force。
  if (prev && !FORCE) {
    const prevSeeds = Number((prev.meta || {}).seeds) || 0;
    const prevCount = Array.isArray(prev.list) ? prev.list.length : 0;
    if (prevSeeds > Number(meta.seeds || 0) || (prevCount > 0 && list.length <= prevCount * 0.9)) {
      console.error(`拒写：本次种子 ${meta.seeds} / 条数 ${list.length}，现有种子 ${prevSeeds} / 条数 ${prevCount}`);
      console.error('  种子变少说明本次不是全量扫描（应加 --scan）；条数缩水 ≥10% 视为异常。确认覆盖请加 --force。');
      process.exitCode = 1;
      return 'refused';
    }
  }
  if (DRY) {
    console.log(`[dry-run] 跳过写入 ${OUT_FILE}`);
    return 'dry';
  }
  await writeFileAtomic(OUT_FILE, '// 由 scripts/fetch-bgm-related.mjs 生成，请勿手动修改\n' +
    'window.GL_BGM_EXTRA = ' + JSON.stringify({ meta, list }) + ';\n', 'utf8');
  return true;
}

// 构建缓存写盘统一走这里，dry-run 时不落盘
async function writeAux(file, data) {
  if (DRY) {
    console.log(`[dry-run] 跳过写入 ${file}`);
    return;
  }
  await writeFileAtomic(file, data, 'utf8');
}

async function main() {
  let otomeBgm = new Set();
  try {
    const block = JSON.parse(await readFile(OTOME_FILE, 'utf8'));
    otomeBgm = new Set((block.bgm || []).map((x) => String(x.i)));
  } catch { /* 黑名单可选 */ }
  const raw = await readFile(path.join(ROOT, 'data', 'galgames.js'), 'utf8');
  const m = raw.match(/window\.GL_DATA\s*=\s*(\[[\s\S]*?\]);/);
  if (!m) throw new Error('未找到 window.GL_DATA');
  const main = JSON.parse(m[1]);

  const mainIds = new Set(main.map((x) => String(x.i)));
  const titleKeys = new Set();
  main.forEach((x) => { addKeys(titleKeys, x.cn); addKeys(titleKeys, x.n); });

  // 其他扩展库的标题：关联库与它们重复会导致页面双卡（现网已有 2 条与 vndb-extra 同名同日期）。
  const otherKeys = new Set();
  for (const [file, name] of [['vndb-extra.js', 'GL_VNDB_EXTRA'], ['recent-extra.js', 'GL_RECENT']]) {
    try {
      const data = parseWindow(await readFile(path.join(ROOT, 'data', file), 'utf8'), name);
      (data.list || []).forEach((x) => {
        addKeys(otherKeys, x.cn);
        addKeys(otherKeys, x.n);
        (x.al || []).forEach((a) => addKeys(otherKeys, a));
      });
    } catch (err) {
      // 缺失时不影响主流程（首次生成场景），但解析失败也不该静默：只提示。
      console.warn(`  读取 ${file} 失败（跳过跨库去重）：${err.message}`);
    }
  }

  if (FROM_SCAN) {
    // 只读 --scan 的详情缓存，不发任何网络请求；缓存缺失直接报错而不是偷偷全量重抓。
    if (!existsSync(DETAILS_CACHE)) {
      throw new Error(`缺少详情缓存 ${DETAILS_CACHE}，请先运行 node scripts/fetch-bgm-related.mjs --scan`);
    }
    const details = JSON.parse(await readFile(DETAILS_CACHE, 'utf8'));
    // 按当前规则与黑名单重新分类：缓存里的 reason=accept 可能是旧规则/旧黑名单的结论，
    // 原样回放会让乙女黑名单与后续规则收紧完全失效。
    const reclassified = [];
    const rows = [];
    let failed = 0;
    Object.entries(details).forEach(([id, d]) => {
      // fetch-failed 记录刻意不带 item（见 --scan 分支），必须先判失败再判 item，
      // 否则这些记录会被静默跳过、failed 恒 0，退出码也永远不会置 1。
      if (d && d.ok === false && d.reason === 'fetch-failed') { failed += 1; return; }
      if (!d || !d.item) return;
      if (!d.ok) return;
      const reason = classify(d.item, otomeBgm);
      if (d.reason !== reason) reclassified.push(`${id}:${d.reason || '?'}->${reason}`);
      if (reason === 'accept') rows.push(d.item);
    });
    rows.sort((a, b) => (b.h || 0) - (a.h || 0));
    const list = [];
    let skippedDup = 0;
    let skippedMainId = 0;
    let skippedCrossLib = 0;
    rows.forEach((item) => {
      // 已在主库（含 Bangumi 改名的情形）或与其他扩展库同名同日期：整条跳过
      if (mainIds.has(String(item.i))) { skippedMainId += 1; return; }
      const keys = new Set();
      addKeys(keys, item.n);
      addKeys(keys, item.cn);
      if ([...keys].some((k) => otherKeys.has(k))) { skippedCrossLib += 1; return; }
      if ([...keys].some((k) => titleKeys.has(k))) { skippedDup += 1; return; }
      keys.forEach((k) => titleKeys.add(k));
      list.push(item);
    });
    const meta = {
      generatedAt: new Date().toISOString(),
      source: 'bangumi-related',
      seeds: main.filter((x) => x.cn || x.n).length,
      candidates: Object.keys(details).length,
      count: list.length,
      skippedDup,
      skippedMainId,
      skippedCrossLib,
      skippedInvalid: Object.keys(details).length - rows.length - failed,
      failed,
      fromScan: true,
    };
    const changed = await writeIfChanged(list, meta);
    console.log(`完成（--from-scan）：关联扩展 ${list.length} 条（候选 ${meta.candidates}，重名 ${skippedDup}，已在主库 ${skippedMainId}，跨库重复 ${skippedCrossLib}，无效 ${meta.skippedInvalid}，抓取失败 ${failed}）${changed === true ? '' : changed === 'refused' ? '，已拒写' : changed === 'dry' ? '，dry-run 未写入' : '，无变化未写入'}`);
    if (reclassified.length) console.log(`按当前规则重新分类 ${reclassified.length} 条：${reclassified.slice(0, 5).join(', ')}`);
    if (failed > 0) process.exitCode = 1;
    console.log(`输出：${OUT_FILE}`);
    return;
  }

  const seeds = main
    .filter((x) => x.cn || x.n)
    .sort((a, b) => (b.h || 0) - (a.h || 0))
    .slice(0, SEEDS);
  console.log(`种子 ${seeds.length} 条，开始读取关联条目`);

  const candidates = new Map();
  const cachedHeads = (SCAN || FROM_SCAN) && !REFRESH_SCAN && existsSync(HEADS_CACHE)
    ? JSON.parse(await readFile(HEADS_CACHE, 'utf8'))
    : null;
  if (cachedHeads) {
    // 缓存候选也要回滤主库：id 后来进了主库的条目不该再作为关联候选。
    Object.entries(cachedHeads).forEach(([id, v]) => { if (!mainIds.has(String(id))) candidates.set(id, v); });
    console.log(`复用关联候选缓存：${candidates.size} 个`);
  } else {
    console.log(`种子 ${seeds.length} 条，开始读取关联条目`);
    let seedDone = 0;
    await mapLimit(seeds, CONCURRENCY, async (seed) => {
      const list = await getJson(`/v0/subjects/${seed.i}/subjects`);
      if (Array.isArray(list)) {
        list.forEach((r) => {
          if (!r || Number(r.type) !== 4) return;
          const id = String(r.id);
          if (mainIds.has(id)) return;
          const cur = candidates.get(id) || { id: Number(r.id), count: 0, name: r.name || '' };
          cur.count += 1;
          candidates.set(id, cur);
        });
      }
      seedDone += 1;
      if (seedDone % 50 === 0 || seedDone === seeds.length) {
        console.log(`  关联种子 ${seedDone}/${seeds.length}，候选 ${candidates.size}`);
      }
    });
    if (SCAN) await writeAux(HEADS_CACHE, JSON.stringify(Object.fromEntries(candidates)));
  }

  if (SCAN) {
    const details = !REFRESH_SCAN && existsSync(DETAILS_CACHE)
      ? JSON.parse(await readFile(DETAILS_CACHE, 'utf8'))
      : {};
    const all = [...candidates.values()].sort((a, b) => b.count - a.count);
    const todo = all.filter((c) => {
      const d = details[String(c.id)];
      // 瞬时抓取失败不能当永久负缓存：下一轮 --scan 继续重试；404/not-game 才长期保留。
      return !d || (d.ok === false && d.reason === 'fetch-failed');
    });
    console.log(`候选 ${all.length} 个，详情已缓存 ${all.length - todo.length}，待抓 ${todo.length}`);
    let scanDone = 0;
    await mapLimit(todo, CONCURRENCY, async (c) => {
      try {
        const full = await getJson(`/v0/subjects/${c.id}`);
        if (!full || Number(full.type) !== 4) {
          details[String(c.id)] = { ok: false, reason: 'not-game' };
        } else {
          const item = slim(full);
          details[String(c.id)] = { ok: true, item, reason: classify(item, otomeBgm) };
        }
      } catch (err) {
        details[String(c.id)] = { ok: false, reason: 'fetch-failed', error: err.message };
      }
      scanDone += 1;
      if (scanDone % 100 === 0) {
        await writeAux(DETAILS_CACHE, JSON.stringify(details), 'utf8');
        console.log(`  详情 ${scanDone}/${todo.length}`);
      }
    });
    await writeAux(DETAILS_CACHE, JSON.stringify(details), 'utf8');

    const buckets = {};
    const accepted = [];
    const nearMiss = [];
    for (const c of all) {
      const d = details[String(c.id)];
      if (!d) continue;
      const reason = d.reason || 'unknown';
      buckets[reason] = (buckets[reason] || 0) + 1;
      if (!d.item) continue;
      const item = d.item;
      const keys = new Set();
      addKeys(keys, item.n);
      addKeys(keys, item.cn);
      const dup = [...keys].some((k) => titleKeys.has(k));
      const row = {
        id: item.i, name: item.n, cn: item.cn, d: item.d, h: item.h,
        gt: item.gt, tg: item.tg, dev: item.dev, dup, count: c.count,
      };
      if (reason === 'accept') accepted.push(row);
      else if (reason === 'gt-not-adv' || reason === 'no-romance-tag') nearMiss.push(row);
    }
    const report = { generatedAt: new Date().toISOString(), candidates: all.length, buckets, accepted, nearMiss };
    await writeAux(SCAN_OUT, JSON.stringify(report), 'utf8');
    console.log('分类：' + Object.entries(buckets).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(' · '));
    console.log(`符合当前规则 ${accepted.length} 条（其中与主库重名 ${accepted.filter((x) => x.dup).length}）`);
    console.log(`近似候选 ${nearMiss.length} 条`);
    nearMiss.sort((a, b) => (b.h || 0) - (a.h || 0)).slice(0, 25).forEach((x) =>
      console.log(`  ~[${x.id}] ${x.cn || x.name} | ${x.gt || '无类型'} | ${(x.tg || []).join(',') || '无题材'} | h${x.h || 0}`));
    // 本分支只写缓存、不写数据，但抓取失败同样要给出非零退出码，否则 cron/CI 会把
    // 「详情抓了一半就限流」当成成功。
    if (buckets['fetch-failed']) process.exitCode = 1;
    console.log(`输出：${SCAN_OUT}`);
    return;
  }

  const ordered = [...candidates.values()].sort((a, b) => b.count - a.count).slice(0, LIMIT);
  console.log(`关联候选 ${candidates.size} 个，取前 ${ordered.length} 个补齐详情`);

  const list = [];
  let skippedDup = 0;
  let skippedInvalid = 0;
  let skippedCrossLib = 0;
  let failed = 0;
  let done = 0;
  await mapLimit(ordered, CONCURRENCY, async (c) => {
    done += 1;
    try {
      const full = await getJson(`/v0/subjects/${c.id}`);
      if (!full || Number(full.type) !== 4) {
        skippedInvalid += 1;
      } else {
        const item = slim(full);
        // 评分可以缺失（显示「暂无」）；日期 / 封面 / 平台 / 开发商齐全，且必须像 galgame
        if (!item.d || !item.img || !item.dev || !item.pl ||
            otomeBgm.has(String(item.i)) || (item.tg || []).includes('oto') || !isGalLike(item)) {
          skippedInvalid += 1;
        } else {
          const keys = new Set();
          addKeys(keys, item.n);
          addKeys(keys, item.cn);
          let dup = false;
          let cross = false;
          keys.forEach((k) => { if (titleKeys.has(k)) dup = true; if (otherKeys.has(k)) cross = true; });
          if (cross) {
            skippedCrossLib += 1;
          } else if (dup) {
            skippedDup += 1;
          } else {
            list.push(item);
            keys.forEach((k) => titleKeys.add(k));
          }
        }
      }
    } catch (err) {
      failed += 1;
      console.warn(`  [${c.id}] ${c.name} 失败：${err.message}`);
    }
    if (done % 50 === 0) {
      console.log(`  详情 ${done}/${ordered.length}，已收 ${list.length}，重名 ${skippedDup}，无效 ${skippedInvalid}，失败 ${failed}`);
    }
  });

  list.sort((a, b) => (b.h || 0) - (a.h || 0));
  const meta = {
    generatedAt: new Date().toISOString(),
    source: 'bangumi-related',
    seeds: seeds.length,
    candidates: candidates.size,
    count: list.length,
    skippedDup,
    skippedCrossLib,
    skippedInvalid,
    failed,
  };
  const changed = await writeIfChanged(list, meta);
  console.log(`完成：关联扩展 ${list.length} 条（候选 ${candidates.size}，重名 ${skippedDup}，跨库重复 ${skippedCrossLib}，无效 ${skippedInvalid}，失败 ${failed}）${changed === true ? '' : changed === 'refused' ? '，已拒写' : changed === 'dry' ? '，dry-run 未写入' : '，无变化未写入'}`);
  if (failed > 0) process.exitCode = 1;
  console.log(`输出：${OUT_FILE}`);
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
