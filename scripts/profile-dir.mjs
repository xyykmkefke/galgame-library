// 浏览器 profile、一次性临时文件一律落在项目内 .loop/tmp，不写系统临时目录。
// 以前 verify 用 os.tmpdir() 建 profile、gh-push 用 mkdtempSync(tmpdir())：
// 一次运行就在 %TEMP% 留几十 MB，被 Ctrl-C / taskkill 掐断时还会永久留下，
// 且违反「临时文件只放项目内 .loop」的写入边界。.loop 已 gitignore。
import path from 'node:path';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export function profileDir(name) {
  const parent = path.join(ROOT, '.loop', 'tmp');
  mkdirSync(parent, { recursive: true });
  return path.join(parent, name);
}
