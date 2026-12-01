// 读取构建脚本里的 `window.GL_XXX = ...;` 数据文件。
//
// 这段解析在 6 个脚本里逐字节重复（check-version / 两个 match-ymgal / match-vndb-offline /
// prune-vndb-extra-dups / apply-ymgal-aliases），另有 fetch-vndb-relations 的「失败返回 null」变体。
// 统一到这里，正则只此一份：贪婪匹配到最后一个 `};`，能容忍标题里出现分号。
import { readFile } from 'node:fs/promises';

export function parseWindow(raw, name) {
  const m = raw.match(new RegExp('window\\.' + name + '\\s*=\\s*([\\[{][\\s\\S]*[\\]}]);'));
  if (!m) throw new Error('未找到 ' + name);
  return JSON.parse(m[1]);
}

// GL_META 与 GL_DATA 在同一个文件里前后相邻，贪婪匹配会跨过两个变量，所以 META 必须非贪婪。
// 这段正则在 9 个脚本里逐字节重复过，统一到这里。
export function parseMeta(raw) {
  const m = raw.match(/window\.GL_META\s*=\s*(\{[\s\S]*?\});/);
  if (!m) throw new Error('未找到 GL_META');
  return JSON.parse(m[1]);
}

export async function readWindowVar(file, name) {
  try {
    return parseWindow(await readFile(file, 'utf8'), name);
  } catch {
    return null;
  }
}