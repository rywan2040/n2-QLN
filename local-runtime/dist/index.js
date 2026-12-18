#!/usr/bin/env node
"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
// QLN — Query Layer Network MCP server entry point
// Semantic tool dispatcher: route 1000 tools through 1 router
const mcp_js_1 = require("@modelcontextprotocol/sdk/server/mcp.js");
const stdio_js_1 = require("@modelcontextprotocol/sdk/server/stdio.js");
const zod_1 = require("zod");
const path_1 = __importDefault(require("path"));
// Core modules
const config_1 = require("./lib/config");
const store_1 = require("./lib/store");
const embedding_1 = require("./lib/embedding");
const registry_1 = require("./lib/registry");
const vector_index_1 = require("./lib/vector-index");
const router_1 = require("./lib/router");
const executor_1 = require("./lib/executor");
const provider_loader_1 = require("./lib/provider-loader");
const mcp_discovery_1 = require("./lib/mcp-discovery");
const translate_1 = require("./lib/translate");
// MCP Tool (unified)
const qln_call_1 = require("./tools/qln-call");
/** Load provider manifests into registry */
function initProviders(config, registry) {
    if (config.providers?.enabled === false)
        return;
    const provDir = config.providers?.dir || path_1.default.join(__dirname, '..', 'providers');
    const provResult = (0, provider_loader_1.loadProviders)(provDir, registry);
    if (provResult.loaded > 0) {
        console.error(`[QLN] Providers: ${provResult.loaded} tools from ${provResult.details.filter(d => d.status === 'loaded').length} files`);
    }
    if (provResult.failed > 0) {
        console.error(`[QLN] Provider warnings: ${provResult.failed} files failed to load`);
    }
}
/** Schedule async embedding precompute (non-blocking) */
function scheduleEmbeddings(embedding, registry, router) {
    if (!embedding)
        return;
    setImmediate(async () => {
        try {
            await registry.precomputeEmbeddings();
            router.buildIndex();
        }
        catch { /* Ollama not available — Stage 1+2 still work */ }
    });
}
/** 启动预热：串行补翻译 + 重建索引（冷启就绪门禁：IDF/向量/翻译至少跑完首轮再对外稳定） */
function scheduleWarmup(registry, router, embedding) {
    setImmediate(async () => {
        try {
            const w = await registry.warmupTranslations();
            if (w.translated > 0) {
                console.error(`[QLN] translate warmup: ${w.translated} translated, ${w.skipped} skipped, ${w.failed} failed`);
            }
            if (embedding) {
                await registry.precomputeEmbeddings();
            }
            router.buildIndex();
            router.invalidateIDF();
            console.error('[QLN] warmup done: index ready');
        } catch (e) {
            console.error(`[QLN] warmup failed (degraded): ${e && e.message || e}`);
        }
    });
}
async function main() {
    const config = (0, config_1.loadConfig)();
    // 1. Core engine initialization
    const store = new store_1.Store(config.dataDir);
    await store.init();
    const embedding = config.embedding?.enabled
        ? new embedding_1.Embedding(config.embedding)
        : null;
    // 入库翻译：自动读 Aikun 模型清单（见 dist/lib/translate.js）；无模型/Aikun 没开则禁用不影响英文
    const translator = (0, translate_1.createTranslator)(config.translate || {});
    const registry = new registry_1.Registry(store, embedding, translator);
    registry.load();
    // 门表：启动时把 servers-state.json 的开关同步进内存 gateMap（关门条目不删缓存，搜索/执行时挡掉）
    try {
        const _adopt = require('./lib/hermes-adopt');
        const _statePath = path_1.default.join(config.dataDir, 'servers-state.json');
        const _state = _adopt.loadServersState(_statePath);
        if (typeof registry.syncGateMapFromState === 'function')
            registry.syncGateMapFromState(_state);
    } catch { /* ignore: 门表默认全开 */ }
    // 1.5. Provider auto-indexing
    initProviders(config, registry);
    const vectorIndex = new vector_index_1.VectorIndex();
    const router = new router_1.Router(registry, vectorIndex, embedding, config.search?.sourceWeights || {});
    const executor = new executor_1.Executor(config.executor || {});
    const discovery = new mcp_discovery_1.McpDiscovery(registry, router);
    // 2. 预热（翻译补齐 → 向量 → IDF/索引就绪）后对外；此前查询仍可用但排序可能不稳
    scheduleWarmup(registry, router, embedding);
    // 自动读：异步确认翻译模型（不阻塞启动，失败静默）
    translator.warmup().catch(() => { });
    // 3. Create MCP server + register tool
    const pkg = require('../package.json');
    const server = new mcp_js_1.McpServer({ name: 'n2-qln', version: pkg.version });
    (0, qln_call_1.registerQlnCall)(server, zod_1.z, router, executor, registry, discovery);
    // 4. Connect stdio transport
    const transport = new stdio_js_1.StdioServerTransport();
    await server.connect(transport);

    // 4.5. Auto-discover managed MCP backends at startup（自动识别 Hermes 的 mcp_servers + servers.local.js）
    try {
        setTimeout(() => {
            const servers = (typeof discovery.listServers === 'function')
                ? discovery.listServers().filter(s => s.enabled).map(s => ({ name: s.name, origin: s.origin }))
                : [];
            discovery.discoverAll().then((r) => {
                console.error(`[QLN] auto-discover done: ${r.registered} tools from ${r.servers.length} servers (${r.elapsed}ms)`);
            }).catch((err) => {
                console.error(`[QLN] auto-discover failed: ${(err && err.message) || err}`);
            });
        }, 1500);
    } catch { /* manual discover only */ }
    // 5. Hot Reload: watch providers dir for changes
    if (config.providers?.enabled !== false) {
        const provDir = config.providers?.dir || path_1.default.join(__dirname, '..', 'providers');
        (0, provider_loader_1.watchProviders)(provDir, registry, () => {
            router.buildIndex();
        });
    }
}
main().catch((err) => {
    console.error(`[QLN] Fatal: ${err.message}`);
    process.exit(1);
});
//# sourceMappingURL=index.js.map