# galgame-library · 仓库维护约定（AGENTS）

> 本文件是本仓硬性维护约定，AI 与协作者进入前必读。

## 技术形态
- **单文件应用**：`index.html` 是首屏唯一阻塞资源，含页面结构、内联 `<script>` 与 meta；样式已抽出到独立 `styles.css`（不再内联 `<style>`）。
- **CSP 哈希白名单**：内联 `<script>` 受 `Content-Security-Policy` 的 sha256 白名单保护，门禁实现来自 `.pwa-kit` submodule（`scripts/check-csp.mjs` 为薄包装）。
- **数据即快照**：页面运行时读取 `data/*.js`（`window.GL_*` 形式），主库 + VNDB 扩展 + 新作/关联/系列映射分文件存放。

## 关键门禁（改动后必须全绿）
- `npm run check-csp`：CSP 内联脚本哈希一致性。
- `npm run check-version`：版本号、文档统计数字、体积预算、CI 门禁、站点地址等一致性（项数较多，任一漂移即失败）。
- `npm run check-data`：数据质量（重复 ID / 日期 / 评分 / 题材 / 覆盖率 / 字段泄漏），约 1 秒。
- `npm run verify`：浏览器端自动化验收，**需 Edge/Chrome，约 5.5 分钟**，勿套过小的 timeout；仅在收尾时跑一次。
- `npm run audit -- --check`：对比度审计门禁（CI 中运行）。

## 数据与文档
- **`data/` 是自动刷新快照，不要手改**：由云端 `.github/workflows/refresh-data.yml` 定时增量刷新，改 data 会被下次刷新覆盖并可能破坏一致性。数据异常请查 `scripts/` pipeline 或 workflow 日志。
- **统计数字自动对齐**：README/HANDOVER 的作品数、覆盖率等由 `scripts/sync-stats.mjs` 在刷新后写入，数据变化后不要手改文档数字。
- **发版**：用 `npm run bump`（`.pwa-kit/bump.mjs` + `.pwabump.json`，已排除 `data/`）；有数据文件变化时同步升级 `sw.js` 缓存名。

## 脚本分组（认知归类，**不物理移动**）
- **lib（共享库，留在 scripts/）**：`util.mjs`、`window-data.mjs`、`genres.mjs`、`genre-fill.mjs`、`profile-dir.mjs`、`browser-lock.mjs` —— 被多数脚本 `import`。
- **fetch（抓取上游）**：`fetch-games`、`fetch-vndb*`、`fetch-ymgal*`、`fetch-bgm-related`、`fetch-recent-index`。
- **build/enrich（离线补全与构建）**：`build-*`、`enrich-*`、`fill-*`、`match-*`、`apply-*`、`prune-*`、`remove-*`、`mark-*`。
- **check（门禁）**：`check-csp`、`check-data`、`check-version`。
> ⚠️ 59 个脚本大量互引用相对路径、`package.json` 40+ 处 `scripts/` 引用——**不要**搬到 `scripts/data/`（破坏相对 import 与 CI，收益远低于风险）。此处仅认知归类。

## 常见坑
- **改内联脚本后必须重算 CSP 哈希**：改 `index.html` 里的内联 `<script>` 后，跑 `npm run check-csp -- --write` 写回，否则 `check-csp`/`check-version` 会失败。只改 CSS/`styles.css` 不触发。
- **CSS 注释里不要出现字面 `<script>`**：会被 `check-csp` 的内联脚本检测正则误判。
- **submodule 必须递归拉取**：`.pwa-kit` 是 submodule，clone 时用 `git clone --recursive`，CI 用 `submodules: recursive`；否则 `check-csp`/`bump` 找不到实现。
- **体积预算**：`index.html` 体积受门禁约束（`check-version` <400KB 及 CI 独立体积预算断言），膨胀即视为回归，优先拆文件或删冗余而非放宽阈值。
## 前端设计硬底线（2026-12-19 落地）

工作区守则：`../../frontend-opt/design-rules-and-references.md`。改动用户可见界面时至少守住：

- **字号**：正文默认档 ≥14px、任何可见文字 ≥12px、移动端表单输入 ≥16px（防 iOS Safari 聚焦自动缩放）。
- **命中区**：桌面 ≥24×24 CSS px、触屏 ≥44×44、相邻 ≥8px；视觉元素可以小，用 padding 撑命中区。
- **对比度**：正文 ≥4.5:1、大字与非文本部件（含焦点指示器）≥3:1；状态不能只靠颜色。
- **响应式**：320 CSS px 宽度无横向滚动；键盘全流程可达，焦点可见且不被吸顶/浮层遮挡。
- **裁决顺序**：可访问性与可读性硬底线 > 既有题材身份 > 新增装饰。不达标又必须保留的，按守则 §4 在本仓 `STATUS.md` / 交接文档登记豁免（写清哪条、为什么、影响面、复查时间）。

机检（工作区根执行，四视口 1280/1024/390/320，产出 `audit.json` 与截图）：
`node frontend-opt/tools/audit-rules.mjs .repos/<本仓> "" frontend-opt/evidence/rules-audit-<日期>`
## 遮罩口径例外（2026-12-19，G-9 登记）

- 宪章「零半透明」对**详情 / 帮助遮罩层**作例外放宽：`.modal-mask` 与 `.help-mask` 统一为 `rgba(0,0,0,.62)`，两类遮罩必须同值，避免同一交互出现两套观感。
- 例外只限遮罩背景层；其余面板与章节仍保持零半透明。宪章正文不改，改动依据记在本节与 `HANDOVER.md`。
