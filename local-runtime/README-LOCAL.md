# local-runtime — 本机定制版快照

这个目录是本机实际运行中的 n2-qln 构建产物与随附控制台，**不是**上游
`src/` 的编译输出备份，而是包含若干本地改动的工作版本：

| 内容 | 说明 |
|---|---|
| `dist/` | 已编译的 CommonJS 产物，`node dist/index.js` 可直接跑 |
| `console.html` / `console-server.js` | 三级控制台（服务器托管、开关、检索调试） |
| `package.json` / `README*.md` / `LICENSE` | 与构建对应的包元数据与文档 |

## 与上游的差异

- **`hermes-adopt.js` 的配置发现路径**：上游写死特定机器路径，这里改为按
  `HERMES_CONFIG` → `HERMES_HOME` → `HERMES_PROFILES_DIR` → 用户目录下的
  `AppData/Local/hermes`、`.hermes`、`.local/share/hermes` 顺序发现，并遍历
  `profiles/*/config.yaml`。这样换一台机器不必改代码。
- `dist/lib/` 下额外带有 `translate.js`、`vector-index.js`、`validator.js`
  等本地模块。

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
