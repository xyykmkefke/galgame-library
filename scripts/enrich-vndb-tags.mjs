// 为现有 VNDB 扩展补充题材：只重抓没有 tg 的条目标签，不重新跑整条抓取链
// 用法：node scripts/enrich-vndb-tags.mjs

import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { mapVndbGenres, genreFromTitle } from './vndb-genre-map.mjs';
import { sleep, writeFileAtomic } from './util.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const FILE = path.join(ROOT, 'data', 'vndb-extra.js');
const API = 'https://api.vndb.org/kana/vn';
const UA = 'galgame-library/2.0 (https://github.com/xyykmkefke/galgame-library)';
const BATCH = 50;
const DELAY_MS = 1600;


async function queryTags(ids) {
  // 单条 id 必须用 ['id','=']，VNDB 的 ['or', ...] 至少要两个操作数；否则最后一批恰好 1 条时
  // 永远 400、整轮白跑。
  const filters = ids.length === 1 ? ['id', '=', ids[0]] : ['or'].concat(ids.map((id) => ['id', '=', id]));
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const res = await fetch(API, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'User-Agent': UA },
        body: JSON.stringify({
          filters,
          fields: 'id,tags{name,rating,spoiler}',
          results: ids.length,
        }),
        signal: AbortSignal.timeout(60000),
      });
      if (res.status === 429) {
        console.warn('  限流，等待 60s');
        await sleep(60000);
        continue;
      }
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return await res.json();
    } catch (err) {
      if (attempt === 3) throw err;
      console.warn(`  重试 ${attempt}/2：${err.message}`);
      await sleep(attempt * 3000);
    }
  }
  // 不能返回空 results：调用方会把整批当成「真的没有标签」计入 checked，永远不再重试。
  throw new Error('VNDB 标签查询 429 重试耗尽（' + ids.length + ' 条）');
}

async function main() {
  const raw = await readFile(FILE, 'utf8');
  const m = raw.match(/window\.GL_VNDB_EXTRA\s*=\s*(\{[\s\S]*\});/);
  if (!m) throw new Error('未找到 window.GL_VNDB_EXTRA');
  const data = JSON.parse(m[1]);
  const list = Array.isArray(data.list) ? data.list : [];
  const byVx = new Map(list.map((x) => [String(x.vx), x]));
  const missing = list.filter((x) => !Array.isArray(x.tg) || !x.tg.length);
  console.log(`无题材条目 ${missing.length} / ${list.length}，开始补标签`);

  let tagAdded = 0;
  let titleAdded = 0;
  let checked = 0;
  let savedCount = 0;

  function save() {
    data.meta.genreEnrich = {
      at: new Date().toISOString(),
      checked: checked,
      tagAdded: tagAdded,
      titleAdded: titleAdded,
      remaining: list.filter((x) => !Array.isArray(x.tg) || !x.tg.length).length,
    };
    const content = '// 由 scripts/fetch-vndb-extra.mjs 生成，请勿手动修改\n' +
      'window.GL_VNDB_EXTRA = ' + JSON.stringify(data) + ';\n';
    return writeFileAtomic(FILE, content, 'utf8');
  }

  for (let i = 0; i < missing.length; i += BATCH) {
    const batch = missing.slice(i, i + BATCH);
    const json = await queryTags(batch.map((x) => x.vx));
    (json.results || []).forEach((c) => {
      const item = byVx.get(String(c.id));
      if (!item) return;
      let tg = mapVndbGenres(c.tags);
      let viaTitle = false;
      if (!tg.length) {
        tg = genreFromTitle(item.n);
        viaTitle = tg.length > 0;
      }
      if (!tg.length) return;
      item.tg = tg;
      if (viaTitle) titleAdded += 1;
      else tagAdded += 1;
    });
    checked += batch.length;
    // 每批有新增就立即落盘：后半程限流失败或中断时，已补的成果不会随整轮一起丢。
    if (tagAdded + titleAdded > savedCount) {
      await save();
      savedCount = tagAdded + titleAdded;
    }
    if ((i + BATCH) % 500 === 0 || i + BATCH >= missing.length) {
      console.log(`  进度 ${Math.min(i + BATCH, missing.length)}/${missing.length}，标签补 ${tagAdded}，标题补 ${titleAdded}`);
    }
    await sleep(DELAY_MS);
  }

  const still = list.filter((x) => !Array.isArray(x.tg) || !x.tg.length).length;
  // 一条都没补上就不写盘：否则每次都会重写整份扩展库、只为记一个空的时间戳，
  // 让「跑一遍补标签」看起来像数据更新（与 build-pinyin 的空写问题同源）。
  if (!tagAdded && !titleAdded) {
    console.log(`\n无新增，未写数据（仍无题材 ${still} / ${list.length}）`);
    return;
  }
  if (tagAdded + titleAdded > savedCount) await save();
  console.log(`完成：标签补 ${tagAdded}，标题补 ${titleAdded}，仍无题材 ${still} / ${list.length}`);
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
