// CSP 内联脚本哈希门禁 —— 薄包装，实际实现见 pwa-kit submodule（.pwa-kit/check-csp.mjs）。
// 用法：node scripts/check-csp.mjs [--write]
import path from 'node:path';
import { checkCsp } from '../.pwa-kit/check-csp.mjs';

const write = process.argv.includes('--write');
const res = await checkCsp({
  root: path.resolve(import.meta.dirname, '..'),
  file: 'index.html',
  write,
});

if (res.fatal) {
  console.error('FAIL ' + res.fatal);
  process.exit(1);
}
if (!write) {
  if (!res.ok) {
    console.error('FAIL ' + res.fails.join('；'));
    process.exit(1);
  }
  console.log(`OK 内联脚本 ${res.inlineCount} 个，CSP 哈希 ${res.cspHashes.length} 条`);
} else {
  console.log('已写回 index.html');
}
process.exit(res.ok || write ? 0 : 1);