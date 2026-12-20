"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.McpDiscovery = void 0;
// QLN — MCP Auto-Discovery: scan connected MCP servers and auto-index their tools
// Killer feature: QLN becomes the universal MCP hub
const index_js_1 = require("@modelcontextprotocol/sdk/client/index.js");
const stdio_js_1 = require("@modelcontextprotocol/sdk/client/stdio.js");
const streamableHttp_1 = require("@modelcontextprotocol/sdk/client/streamableHttp.js");
const hermes_adopt_1 = require("./hermes-adopt");
const path_1 = require("path");
const schema_1 = require("./schema");
/**
 * MCP Auto-Discovery engine.
 *
 * Connects to external MCP servers, lists their tools,
 * and registers them in the QLN index for semantic routing.
 *
 * Usage:
 *   const discovery = new McpDiscovery(registry, router);
 *   const result = await discovery.discoverAll(serverConfigs);
 */
class McpDiscovery {
    _registry;
    _router;
    _timeout;
    /** Active MCP client connections (for live proxy execution) */
    _clients;
    /** Exact discovered target -> server/tool route; never parse by delimiter. */
    _targetMap;
    /** 托管清单状态：name -> {config, origin, enabled, status, toolCount, error} */
    _managed;
    _dataDir;
    constructor(registry, router, timeout = 15000, dataDir = null) {
        this._registry = registry;
        this._router = router;
        this._timeout = timeout;
        this._clients = new Map();
        this._targetMap = new Map();
        this._managed = new Map();
        this._dataDir = dataDir || path_1.join(__dirname, "..", "..", "data");
        // 启动认领：Hermes mcp_servers + servers.local.js 合并（连关着的也记下，方便控制台重新打开）
        try {
            const list = (0, hermes_adopt_1.loadManagedServers)({ dataDir: this._dataDir, includeDisabled: true });
            for (const s of list) {
                this._managed.set(s.name, { config: s, origin: s.origin || "local", enabled: s.enabled !== false, status: s.enabled === false ? "off" : "registered", toolCount: 0, error: "" });
            }
            if (list.length > 0) console.error(`[QLN] managed servers adopted: ${list.map(s => s.name + "[" + (s.origin || "local") + (s.enabled === false ? ":off" : "") + "]").join(", ")}`);
        } catch (e) {
            console.error(`[QLN] managed adopt failed: ${(e && e.message) || e}`);
        }
        // 自清理：托管清单外的历史残留（Hermes 条目已删/已被 .env 排除）→ 清 sqlite 行 + 删状态幽灵行
        this._purgeStaleServers();
    }
    /**
     * 启动自清理：把“库/状态文件里有记录、但已不在托管清单”的服务器整套移除——
     * 删 sqlite 工具行（registry.purgeBySource）+ 删 servers-state.json 幽灵行 + 出托管表。
     * 托管清单 = 当前认领结果（含被门关掉的条目——关门不清缓存，语义保留）；清单外 = 彻底删除/被排除。
     */
    _purgeStaleServers() {
        try {
            const managed = new Set(this._managed.keys());
            const stale = new Set();
            for (const entry of this._registry.getAll()) {
                const src = entry.source || '';
                if (!src.startsWith('mcp:')) continue;
                const server = src.slice(4);
                if (server && !managed.has(server)) stale.add(server);
            }
            if (stale.size === 0) return { purged: 0, servers: [] };
            const purged = [];
            let total = 0;
            for (const server of stale) {
                const n = this._registry.purgeBySource(`mcp:${server}`);
                total += n;
                this._managed.delete(server);
                purged.push(`${server}(${n})`);
            }
            try {
                const statePath = path_1.join(this._dataDir, "servers-state.json");
                const state = (0, hermes_adopt_1.loadServersState)(statePath);
                let dirty = false;
                for (const name of Object.keys(state)) {
                    if (!managed.has(name)) { delete state[name]; dirty = true; }
                }
                if (dirty) (0, hermes_adopt_1.saveServersState)(statePath, state);
            } catch { /* ignore */ }
            if (total > 0) {
                try { this._router.invalidateIDF && this._router.invalidateIDF(); } catch { /* ignore */ }
                this._router.buildIndex();
            }
            console.error(`[QLN] stale servers purged: ${purged.join(", ")}`);
            return { purged: total, servers: purged };
        } catch (e) {
            console.error(`[QLN] stale purge failed: ${(e && e.message) || e}`);
            return { purged: 0, servers: [] };
        }
    }
    /** 控制台：列出全部托管服务器及状态。 */
    listServers() {
        const out = [];
        for (const [name, m] of this._managed) {
            out.push({
                name, origin: m.origin, enabled: m.enabled, status: m.status,
                transport: m.config.url ? "http" : "stdio",
                target: m.config.url || ((m.config.command || "") + " " + ((m.config.args || []).join(" "))).trim(),
                toolCount: m.toolCount, error: m.error || "",
                connected: this._clients.has(name),
            });
        }
        // 状态文件里关掉的也列出来（enabled:false），方便重新打开
        try {
            const state = (0, hermes_adopt_1.loadServersState)(path_1.join(this._dataDir, "servers-state.json"));
            for (const [name, st] of Object.entries(state)) {
                if (!this._managed.has(name)) {
                    out.push({ name, origin: "state", enabled: !!(st && st.enabled !== false), status: "off", transport: "-", target: "", toolCount: 0, error: "", connected: false });
                }
            }
        } catch { /* ignore */ }
        return out.sort((a, b) => a.name.localeCompare(b.name));
    }
    /** 控制台开关（关门不删缓存）：关=只翻门标志+断开连接，缓存/向量/中文说明全保留；开=重连+重发现刷新。 */
    async setEnabled(serverName, enabled) {
        const m = this._managed.get(serverName);
        // 允许通过名字打开不在当前清单里的服务器：从 Hermes 配置重新认领（连关着的也能找回来）
        let target = m;
        if (!target) {
            try {
                const list = (0, hermes_adopt_1.loadManagedServers)({ dataDir: this._dataDir, includeDisabled: true });
                const found = list.find(s => s.name === serverName);
                if (found) {
                    target = { config: found, origin: found.origin || "local", enabled: true, status: "registered", toolCount: 0, error: "" };
                    this._managed.set(serverName, target);
                }
            } catch { /* ignore */ }
        }
        if (!target) return { ok: false, error: `server not found: ${serverName}（先用 servers 动作看清单）` };
        const statePath = path_1.join(this._dataDir, "servers-state.json");
        const state = (0, hermes_adopt_1.loadServersState)(statePath);
        if (!enabled) {
            state[serverName] = { enabled: false };
            (0, hermes_adopt_1.saveServersState)(statePath, state);
            target.enabled = false;
            target.status = "off";
            // 关门：只翻 gate_open 标志 + 断开连接。不删缓存、不清向量/中文说明、不重建索引。
            let cached = 0;
            try { cached = this._registry.setGate(serverName, false); } catch { /* ignore */ }
            const disc = await this._closeClientOnly(serverName).catch(() => false);
            target.toolCount = cached;
            try { this._router.invalidateIDF && this._router.invalidateIDF(); } catch { /* ignore */ }
            return { ok: true, name: serverName, enabled: false, toolCount: cached, cachedTools: cached, disconnected: !!disc };
        }
        state[serverName] = { enabled: true };
        (0, hermes_adopt_1.saveServersState)(statePath, state);
        target.enabled = true;
        try { this._registry.setGate(serverName, true); } catch { /* ignore */ }
        const res = await this._discoverServer(target.config);
        target.status = res.status;
        target.error = res.error || "";
        target.toolCount = res.toolCount || 0;
        if (res.toolCount > 0) this._router.buildIndex();
        return { ok: res.status === "success", name: serverName, enabled: true, status: res.status, toolCount: res.toolCount || 0, error: res.error || "" };
    }
    /**
     * Discover tools from all configured MCP servers.
     * Connects to each server, lists tools, registers in QLN.
     * servers 为空时自动用托管清单（Hermes mcp_servers + servers.local.js）。
     */
    async discoverAll(servers) {
        const t0 = Date.now();
        const results = [];
        let totalRegistered = 0;
        const list = (servers && servers.length) ? servers : [...this._managed.values()].filter(m => m.enabled).map(m => m.config);
        for (const server of list) {
            const result = await this._discoverServer(server);
            results.push(result);
            totalRegistered += result.toolCount;
            const m = this._managed.get(server.name);
            if (m) { m.status = result.status; m.error = result.error || ""; m.toolCount = result.toolCount || 0; }
            if (!this._managed.has(server.name)) {
                this._managed.set(server.name, { config: server, origin: "discover", enabled: true, status: result.status, toolCount: result.toolCount || 0, error: result.error || "" });
            }
        }
        // Rebuild index after all servers discovered
        if (totalRegistered > 0) {
            this._router.buildIndex();
        }
        return {
            total: results.reduce((sum, r) => sum + r.toolCount, 0),
            registered: totalRegistered,
            servers: results,
            elapsed: Date.now() - t0,
        };
    }
    /**
     * Discover tools from a single MCP server.
     */
    async discoverServer(config) {
        const result = await this._discoverServer(config);
        if (result.toolCount > 0) {
            this._router.buildIndex();
        }
        return result;
    }
    /**
     * Get active client connection for live tool execution.
     */
    getClient(serverName) {
        return this._clients.get(serverName) || null;
    }
    /** Resolve an exact discovered target without splitting server names. */
    resolveTarget(target) {
        return this._targetMap.get(target) || null;
    }
    /** Call an exact discovered target with the same timeout as discovery. */
    async callToolTarget(target, args) {
        const route = this.resolveTarget(target);
        if (!route) throw new Error('Unknown MCP tool target: ' + target);
        const client = this.getClient(route.serverName);
        if (!client) throw new Error('MCP server not connected: ' + route.serverName);
        return await this._withTimeout(client.callTool({ name: route.mcpTool, arguments: args || {} }), 'Tool call timeout (' + this._timeout + 'ms)');
    }
    /** 门是否打开（控制台状态为准；无记录视为开）。 */
    isGateOpen(serverName) {
        const m = this._managed.get(serverName);
        if (m) return m.enabled !== false;
        try {
            const state = (0, hermes_adopt_1.loadServersState)(path_1.join(this._dataDir, "servers-state.json"));
            if (state[serverName] && typeof state[serverName].enabled === 'boolean')
                return state[serverName].enabled;
        } catch { /* ignore */ }
        return true;
    }
    /** 三级一览：某服务器下每个工具的门状态（服务器门 + 单工具门）。 */
    listTools(serverName) {
        const all = this._registry.getAll ? this._registry.getAll() : [];
        const filtered = serverName
            ? all.filter(t => t.provider === serverName || t.source === `mcp:${serverName}`)
            : all;
        const gateMap = this._registry.getGateMap ? this._registry.getGateMap() : {};
        return filtered.sort((a, b) => a.name.localeCompare(b.name)).map(t => ({
            name: t.name,
            server: t.provider || (0, schema_1.serverNameFromSource)(t.source) || '',
            source: t.source || '',
            serverOpen: !(t.provider in gateMap && gateMap[t.provider] === false) && t.gateOpen !== false,
            toolOpen: t.toolOpen !== false,
            effectiveOpen: (0, schema_1.isGateOpen)(t, gateMap),
            description: (t.description || '').slice(0, 120),
        }));
    }
    /** 三级开关最里层入口（处理层转调 registry）。 */
    setToolGate(toolName, open) {
        if (this._registry.setToolGate)
            return this._registry.setToolGate(toolName, open);
        return { ok: false, error: 'registry tool gate not available' };
    }
    /**
     * Disconnect all active clients.
     */
    async disconnectAll() {
        for (const [name, client] of this._clients) {
            try {
                await client.close();
            }
            catch {
                console.error(`[QLN] Discovery: failed to disconnect ${name}`);
            }
        }
        this._clients.clear();
        this._targetMap.clear();
    }
    /**
     * Disconnect a single server and purge its cached tools.
     * 注意：控制台“关门”不要走这里（会删缓存）；关门走 _closeClientOnly + setGate。
     */
    async disconnect(serverName) {
        const client = this._clients.get(serverName);
        if (!client)
            return false;
        try {
            await client.close();
        }
        catch { /* ignore */ }
        this._clients.delete(serverName);
        for (const [target, route] of this._targetMap) {
            if (route.serverName === serverName) this._targetMap.delete(target);
        }
        // Purge tools from this server
        this._registry.purgeBySource(`mcp:${serverName}`);
        this._router.buildIndex();
        return true;
    }
    /** 只断开连接、不删缓存（控制台关门专用）。 */
    async _closeClientOnly(serverName) {
        const client = this._clients.get(serverName);
        if (!client)
            return false;
        try { await client.close(); } catch { /* ignore */ }
        this._clients.delete(serverName);
        return true;
    }
    /** @internal Promise timeout used for connect, listTools, and callTool. */
    async _withTimeout(promise, message) {
        let timer;
        try {
            return await Promise.race([promise, new Promise((_, reject) => {
                timer = setTimeout(() => reject(new Error(message)), this._timeout);
            })]);
        } finally {
            if (timer) clearTimeout(timer);
        }
    }
    /** @internal Connect to a single MCP server and list its tools. */
    async _discoverServer(config) {
        const t0 = Date.now();
        const result = {
            server: config.name, status: 'failed', toolCount: 0, tools: [], elapsed: 0,
        };
        let transport = null;
        let client = null;
        try {
            ({ client, transport } = await this._connectServer(config));
            const toolsResult = await this._withTimeout(client.listTools(), `Tool listing timeout (${this._timeout}ms)`);
            const tools = toolsResult.tools || [];
            if (tools.length === 0) {
                result.status = 'success';
                result.elapsed = Date.now() - t0;
                await client.close();
                return result;
            }
            result.toolCount = this._indexTools(config.name, tools);
            this._clients.set(config.name, client);
            client = null;
            result.status = 'success';
            result.tools = tools.map(t => t.name);
            result.elapsed = Date.now() - t0;
            console.error(`[QLN] Discovery: ${config.name} → ${result.toolCount} tools (${result.elapsed}ms)`);
        }
        catch (err) {
            try { if (client) await client.close(); } catch { /* ignore */ }
            try { if (transport) await transport.close(); } catch { /* ignore */ }
            const msg = err instanceof Error ? err.message : String(err);
            result.status = msg.toLowerCase().includes('timeout') ? 'timeout' : 'failed';
            result.error = msg;
            result.elapsed = Date.now() - t0;
            console.error(`[QLN] Discovery: ${config.name} failed — ${msg}`);
        }
        return result;
    }
    /** @internal Create transport + client, connect with timeout. 支持 stdio 与 HTTP。 */
    async _connectServer(config) {
        let transport;
        if (config.url) {
            const headers = {};
            if (config.headers) {
                for (const [k, v] of Object.entries(config.headers)) headers[k] = v;
            }
            transport = new streamableHttp_1.StreamableHTTPClientTransport(new URL(config.url), { requestInit: { headers } });
        } else {
            transport = new stdio_js_1.StdioClientTransport({
                command: config.command, args: config.args,
                env: config.env
                    ? Object.fromEntries(Object.entries({ ...process.env, ...config.env })
                        .filter((pair) => pair[1] !== undefined))
                    : undefined,
                cwd: config.cwd,
            });
        }
        const client = new index_js_1.Client({ name: `qln-discovery-${config.name}`, version: '1.0.0' }, { capabilities: {} });
        try {
            await this._withTimeout(client.connect(transport), `Connection timeout (${this._timeout}ms)`);
            return { client, transport };
        } catch (err) {
            try { await client.close(); } catch { /* ignore */ }
            try { await transport.close(); } catch { /* ignore */ }
            throw err;
        }
    }
    /** @internal Purge old entries + register discovered tools. */
    _indexTools(serverName, tools) {
        // 保留缓存语义：重发现时只删掉“已不存在”的旧工具，仍存在的工具保留向量/中文说明由 register 合并；
        // 关门服务器不会走到这里（discoverAll 只连开门服务器），开门重连时旧缓存先保留再刷新，避免闪断丢说明。
        const existing = new Set(this._registry.getAll().filter(t => t.source === `mcp:${serverName}`).map(t => t.name));
        for (const [target, route] of this._targetMap) {
            if (route.serverName === serverName) this._targetMap.delete(target);
        }
        const incomingNames = new Set(tools.map(tool => `mcp__${serverName}__${tool.name}`));
        for (const name of existing) {
            if (!incomingNames.has(name))
                this._registry.remove(name);
        }
        const rawTools = tools.map(tool => ({
            name: `mcp__${serverName}__${tool.name}`,
            description: tool.description || '',
            source: `mcp:${serverName}`,
            category: (0, schema_1.inferCategory)(tool.name, 'mcp'),
            provider: serverName,
            inputSchema: tool.inputSchema ?? null,
            tags: [`mcp`, serverName, tool.name],
            boostKeywords: this._generateBoostKeywords(tool.name, tool.description || ''),
        }));
        for (const tool of tools) {
            this._targetMap.set(`mcp__${serverName}__${tool.name}`, { serverName, mcpTool: tool.name });
        }
        return this._registry.registerBatch(rawTools);
    }
    /**
     * Generate boost keywords from tool name and description.
     * Extracts action verbs and key nouns for BM25 boosting.
     */
    _generateBoostKeywords(name, description) {
        // Split camelCase/snake_case tool name into words
        const nameWords = name
            .replace(/([a-z])([A-Z])/g, '$1 $2')
            .replace(/[_\-.]/g, ' ')
            .toLowerCase()
            .split(/\s+/)
            .filter(w => w.length > 2);
        // Extract first sentence of description
        const firstSentence = description.split(/[.!?]/)[0] || '';
        const descWords = firstSentence
            .toLowerCase()
            .split(/\s+/)
            .filter(w => w.length > 3)
            .slice(0, 5);
        // Combine unique words (max 10)
        const combined = [...new Set([...nameWords, ...descWords])].slice(0, 10);
        return combined.join(' ');
    }
}
exports.McpDiscovery = McpDiscovery;
//# sourceMappingURL=mcp-discovery.js.map