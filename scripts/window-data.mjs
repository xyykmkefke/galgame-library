// 读取构建脚本里的 `window.GL_XXX = ...;` 数据文件。
//
// 这段解析在 6 个脚本里逐字节重复（check-version / 两个 match-ymgal / match-vndb-offline /
// prune-vndb-extra-dups / apply-ymgal-aliases），另有 fetch-vndb-relations 的「失败返回 null」变体。
// 统一到这里：
//   - 不再用贪婪正则（原实现假设目标变量是文件里最后一个 `];` / `};`，GL_META 一旦挪到
//     GL_DATA 之后、或赋值后追加含括号的注释，30 余处调用会一起解析失败）；
//   - 改为从 `window.<name>` 的赋值处做括号配平扫描，字符串内的括号不计数；
//   - 赋值后必须紧跟分号。
import { readFile } from 'node:fs/promises';

function extractAssignment(raw, name) {
  const marker = 'window.' + name;
  // 变量名要有边界：`window.GL_VNDB` 是 `window.GL_VNDB_EXTRA` 的前缀，
  // 纯 indexOf 会让误传文件静默解析成另一个全局。下一个字符不能是标识符字符。
  let at = -1;
  let from = 0;
  while (true) {
    const hit = raw.indexOf(marker, from);
    if (hit < 0) break;
    const next = raw[hit + marker.length] || '';
    if (!/[A-Za-z0-9_$]/.test(next)) { at = hit; break; }
    from = hit + marker.length;
  }
  if (at < 0) throw new Error('未找到 ' + name);
  const eq = raw.indexOf('=', at + marker.length);
  if (eq < 0) throw new Error('未找到 ' + name + ' 的赋值');
  let i = eq + 1;
  while (i < raw.length && /\s/.test(raw[i])) i += 1;
  const open = raw[i];
  if (open !== '[' && open !== '{') throw new Error(name + ' 不是数组或对象');
  let depth = 0;
  let inStr = false;
  let quote = '';
  let esc = false;
  for (let j = i; j < raw.length; j += 1) {
    const c = raw[j];
    if (inStr) {
      if (esc) { esc = false; continue; }
      if (c === '\\') { esc = true; continue; }
      if (c === quote) inStr = false;
      continue;
    }
    if (c === '"' || c === "'") { inStr = true; quote = c; continue; }
    if (c === open) depth += 1;
    else if (c === (open === '[' ? ']' : '}')) {
      depth -= 1;
      if (depth === 0) {
        if (!/^\s*;/.test(raw.slice(j + 1))) throw new Error(name + ' 结尾缺少分号');
        return raw.slice(i, j + 1);
      }
    }
  }
  throw new Error(name + ' 括号不闭合');
}

export function parseWindow(raw, name) {
  return JSON.parse(extractAssignment(raw, name));
}

export function parseMeta(raw) {
  return JSON.parse(extractAssignment(raw, 'GL_META'));
}

export async function readWindowVar(file, name) {
  let raw;
  try {
    raw = await readFile(file, 'utf8');
  } catch (err) {
    // 只有「文件不存在」能降级成 null；读坏/无权限不是同一件事，必须抛出。
    if (err.code === 'ENOENT') return null;
    throw err;
  }
  return parseWindow(raw, name);
}