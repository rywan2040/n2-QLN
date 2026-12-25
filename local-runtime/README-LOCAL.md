# local-runtime — 本机定制版快照

这个目录是本机实际运行中的 n2-qln 构建产物与随附控制台，**不是**上游
`src/` 的编译输出备份，而是包含若干本地改动的工作版本：

| 内容 | 说明 |
|---|---|
| `dist/` | 已编译的 CommonJS 产物，`node dist/index.js` 可直接跑 |
| `console.html` / `console-server.js` | 三级控制台（服务器托管、开关、检索调试） |
| `package.json` / `README*.md` / `LICENSE` | 与构建对应的包元数据与文档 |
| `scripts/apply-contract-patches.js` | dist-only 合约补丁入口：幂等重放，首次改动前留 `*.bak-contract` 备份 |
| `test/` | 合约测试、评分自检、schema 迁移检查（`npm test` 跑这三个文件） |

## 与上游的差异

- **`hermes-adopt.js` 的配置发现路径**：上游写死特定机器路径，这里改为按
  `HERMES_CONFIG` → `HERMES_HOME` → `HERMES_PROFILES_DIR` → 用户目录下的
  `AppData/Local/hermes`、`.hermes`、`.local/share/hermes` 顺序发现，并遍历
  `profiles/*/config.yaml`。这样换一台机器不必改代码。
- `dist/lib/` 下额外带有 `translate.js`、`vector-index.js`、`validator.js`
  等本地模块。
- **`dist/` 的合约补丁**：`scripts/apply-contract-patches.js` 对 `schema` / `store` /
  `registry` / `router` / `mcp-discovery` / `qln-call` / `qln-helpers` 做受保护替换
  （schema 搜索文本、绝对余弦语义分、精确 target 路由、超时清理、0 调用不给成功
  率加成等）。改 `dist/` 前先改补丁脚本，别手改。

## 不包含的内容（见仓库根 `.gitignore`）

- `data/`：SQLite 检索库（`qln-tools.sqlite`），运行期生成
- `node_modules/`
- `config.local.js`：本地端点与 API key 读取逻辑
- `.env`、`servers.local.js`、`*.bak-*`、`*.orig`

## 用法

```bash
cd local-runtime
node dist/index.js          # 以 stdio 方式作为 MCP 服务器运行
node console-server.js      # 启动控制台（默认读 data/ 下的库，需先跑过一次）
```

要重新构建 `dist/`，需要上游 `src/` 与 `tsc`；本目录只保留产物。
