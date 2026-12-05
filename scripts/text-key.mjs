// 别名归一：NFKC + 小写 + 去掉全部非字母数字（标点、空白、全半角差异一并抹平）。
//
// 这是「同一个名字的哪种写法」的统一口径：别名判重、别名卫生检查、页面搜索都按它对齐。
// 此前各脚本各写一份（check-data 里就有三份：主库 norm / 扩展 aliasNorm / 月幕 yNorm），
// 一份漏改就会出现「主库干净、扩展库脏」的分裂，v2.51.18–v2.51.20 三轮都在补这个。
export function norm(value) {
  return String(value || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '');
}

// 标题匹配用的保守归一：NFKC + 小写 + 去空白与一小组常见日文/全角标点，
// 但保留 & + 等符号（它们可能是标题的一部分，用于「完全相等」匹配时不能误伤）。
// 抓取、重匹配、离线匹配共 8 个脚本此前各写一份完全相同的实现，统一到这里。
export function titleKey(value) {
  return String(value || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s\u3000]+/g, '')
    .replace(/[\u0021-\u0025\u0027-\u002a\u002c-\u002f:-@\[-`{-~！-／：-＠［-｀｛-～・、。…‥「」『』【】《》（）〈〉〔〕~～〜]/g, '');
}

// 归一后的键太短容易误配：中文/假名 2 字起，拉丁/数字 3 字起，纯数字一律拒绝。
// 重匹配与离线匹配必须共用这一口径，否则「1 字 CJK / 2 字拉丁别名」在一边被
// 过滤、在另一边却构成完全相等命中，同一条数据会因走哪条链而不同。
export function usableKey(key) {
  if (!key) return false;
  if (/^\d+$/.test(key)) return false;
  return /[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff]/.test(key) ? key.length >= 2 : key.length >= 3;
}