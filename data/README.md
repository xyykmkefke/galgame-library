# data/ 数据目录说明

本目录是**galgame 数据库快照**（`galgames.js`、`*-main.json`、`vndb-*.js` 等），由云端定时任务自动刷新
（见 `.github/workflows/refresh-data.yml`），抓取/富化/构建脚本在 `scripts/`（大量 `fetch-*` / `enrich-*` / `build-*`）。

## 维护约定（降低后期维护压力）
- ⚠️ **不要手工编辑本目录**：会被下次刷新覆盖，且可能破坏数据一致性（注意：数据文件里出现的"版本号样"字符串多为数据巧合，勿当版本号改）。
- 数据异常 → 查 `scripts/` 对应 pipeline 或 workflow 运行日志，**不要改 data/**。
- 发版走 `npm run bump`（见 `.pwabump.json`，已排除 data/），与 data/ 无关。
- 数据管道属低频维护（云端已自动），平时不碰；脚本坏了再按 scripts/ 排查。