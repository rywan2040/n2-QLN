"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.Registry = void 0;
// QLN — L2 tool index (memory cache + SQLite persistence)
// Tool CRUD, batch registration, embedding precomputation, usage tracking
const schema_1 = require("./schema");
/**
 * Tool registry — in-memory cache (Map) + SQLite persistence.
 * Designed for up to 1000 tools.
 */
class Registry {
    _store;
    _embedding;
    _translate;
    _cache;
    constructor(store, embedding = null, translate = null) {
        this._store = store;
        this._embedding = embedding;
        this._translate = translate || null;
        this._cache = new Map();
    }
    /** 注入翻译器（启动时自动读 Aikun 后设置）。 */
    setTranslator(t) { this._translate = t || null; }
    getTranslator() { return this._translate || null; }
    /** Load all entries from SQLite into memory cache */
    load() {
        this._cache.clear();
        const rows = this._store.loadAll();
        for (const row of rows) {
            const entry = this._rowToEntry(row);
            const rebuiltSearchText = (0, schema_1.buildSearchText)(entry);
            const searchTextChanged = entry.searchText !== rebuiltSearchText;
            const usageCount = entry.usageCount || 0;
            const successRateChanged = usageCount === 0 && entry.successRate !== 0;
            entry.searchText = rebuiltSearchText;
            if (searchTextChanged) entry.embedding = null;
            this._cache.set(row.name, entry);
            // Persist the schema-text migration without deleting any tool rows.
            if (searchTextChanged || successRateChanged) {
                if (successRateChanged) entry.successRate = 0;
                this._store.upsert(entry);
                if (searchTextChanged && this._store.clearEmbedding) this._store.clearEmbedding(entry.name);
            }
        }
    }
    // ── CRUD ──
    /**
     * Register a tool (update if exists, preserve existing stats).
     */
    register(raw) {
        const entry = (0, schema_1.createToolEntry)(raw);
        const existing = this._cache.get(entry.name);
        if (existing) {
            entry.usageCount = existing.usageCount || entry.usageCount;
            entry.successRate = existing.successRate ?? entry.successRate;
            if (existing.embedding && !entry.embedding) {
                entry.embedding = existing.embedding;
            }
            // 三级开关：注册刷新不能把用户手动关掉的单工具门冲开；服务器门同理保留到 setGate 统一翻
            if (existing.toolOpen === false && typeof raw.toolOpen !== 'boolean')
                entry.toolOpen = false;
            if (existing.gateOpen === false && typeof raw.gateOpen !== 'boolean')
                entry.gateOpen = false;
        }
        entry.searchText = (0, schema_1.buildSearchText)(entry);
        this._cache.set(entry.name, entry);
        this._store.upsert(entry);
        // 入库翻译（同步触发 fire-and-forget，不阻塞注册主路）：
        // 描述为英文且无中文侧文本时，调 Aikun 翻一次写回 zh_* 并重算向量失效。
        const desc = entry.description || '';
        if (this._translate && !entry.zhDescription && desc.length > 10 && !(0, schema_1.containsCjk)(desc)) {
            const t = this._translate;
            const snapshotName = entry.name;
            const snapshotDesc = desc;
            (async () => {
                try {
                    const zh = await t.translate(snapshotDesc);
                    if (!zh) return;
                    const cur = this._cache.get(snapshotName);
                    if (!cur) return;
                    cur.zhDescription = zh;
                    cur.zhTriggers = (0, schema_1.buildZhTriggers)(zh, snapshotName);
                    cur.searchText = (0, schema_1.buildSearchText)(cur);
                    cur.embedding = null; // 中英混合文本变了，旧向量失效等重算
                    this._store.upsert(cur);
                } catch { /* 翻译失败静默：英文路径不受影响 */ }
            })();
        }
        return entry;
    }
    /** Batch register tools (single disk write at the end). */
    registerBatch(tools) {
        this._store.beginBatch();
        let count = 0;
        try {
            const pending = [];
            for (const raw of tools) {
                try {
                    const e = this.register(raw);
                    count++;
                    // 批量路径下 register 内部已触发 fire-and-forget 翻译；
                    // 这里只收集需补向量失效的英文工具，批量翻译在 warmupTranslations 统一做。
                    pending.push(e);
                }
                catch { /* skip invalid */ }
            }
        }
        finally {
            this._store.endBatch();
        }
        return count;
    }
    /**
     * 启动预热：给已入库但缺中文侧文本的英文工具批量翻译（Aikun 自动读模型）。
     * 串行执行避免打爆上游；失败跳过，已翻过的跳过。返回 {translated, skipped, failed}。
     */
    async warmupTranslations(maxCount = 0) {
        if (!this._translate) return { translated: 0, skipped: 0, failed: 0 };
        const avail = await this._translate.isAvailable().catch(() => false);
        if (!avail) return { translated: 0, skipped: this._cache.size, failed: 0 };
        let translated = 0, skipped = 0, failed = 0;
        const targets = [];
        for (const entry of this._cache.values()) {
            if (!entry.zhDescription && (entry.description || '').length > 10 && !(0, schema_1.containsCjk)(entry.description || '')) {
                targets.push(entry);
            } else skipped++;
        }
        const limit = maxCount > 0 ? Math.min(maxCount, targets.length) : targets.length;
        this._store.beginBatch();
        try {
            for (let i = 0; i < limit; i++) {
                const entry = targets[i];
                try {
                    const zh = await this._translate.translate(entry.description);
                    if (!zh) { failed++; continue; }
                    entry.zhDescription = zh;
                    entry.zhTriggers = (0, schema_1.buildZhTriggers)(zh, entry.name);
                    entry.searchText = (0, schema_1.buildSearchText)(entry);
                    entry.embedding = null;
                    this._store.upsert(entry);
                    translated++;
                } catch { failed++; }
            }
        } finally {
            this._store.endBatch();
        }
        return { translated, skipped, failed };
    }
    /** Remove a tool. */
    remove(name) {
        const had = this._cache.has(name);
        this._cache.delete(name);
        if (had)
            this._store.remove(name);
        return had;
    }
    /** Purge all tools by source (for re-sync). */
    purgeBySource(source) {
        const toDelete = [];
        for (const [name, entry] of this._cache) {
            if (entry.source === source)
                toDelete.push(name);
        }
        for (const name of toDelete)
            this._cache.delete(name);
        this._store.purgeBySource(source);
        return toDelete.length;
    }
    get(name) {
        return this._cache.get(name) || null;
    }
    getAll() {
        return Array.from(this._cache.values());
    }
    /** 内存门表：server -> false 表示关门（缓存保留、不返回）。由启动时读状态文件 + 控制台开关维护。 */
    _gateMap = {};
    setGateMap(map) { this._gateMap = map || {}; }
    getGateMap() { return this._gateMap; }
    isGateOpenFor(entry) { return (0, schema_1.isGateOpen)(entry, this._gateMap); }
    /** 控制台关门/开门：只翻标志 + 落盘，不删缓存、不清向量/中文说明。 */
    setGate(serverName, open) {
        const source = `mcp:${serverName}`;
        this._gateMap[serverName] = !!open;
        let n = 0;
        for (const entry of this._cache.values()) {
            if (entry.source === source || entry.provider === serverName) {
                entry.gateOpen = !!open;
                this._store.upsert(entry);
                n++;
            }
        }
        // 同步落盘该 server 在库里残留行（内存未加载的旧行也翻标志，靠全表更新更稳）
        try { this._store.setGateBySource(source, open ? 1 : 0); } catch { /* ignore */ }
        return n;
    }
    /** 三级开关最里层：只翻单个工具的 toolOpen，不动同服务器其他工具，不删缓存。 */
    setToolGate(toolName, open) {
        const entry = this._cache.get(toolName) || null;
        if (!entry)
            return { ok: false, error: `tool not found: ${toolName}（先用 tools 动作看清单）` };
        entry.toolOpen = !!open;
        this._store.upsert(entry);
        try { this._store.setToolGateByName(toolName, open ? 1 : 0); } catch { /* ignore */ }
        return { ok: true, name: toolName, open: !!open, server: entry.provider || '', source: entry.source || '' };
    }
    /** 仅内存门表（启动时从 servers-state.json 同步到已加载条目的 gateOpen）。 */
    syncGateMapFromState(state) {
        const map = {};
        for (const [name, st] of Object.entries(state || {})) {
            if (st && typeof st.enabled === 'boolean')
                map[name] = st.enabled;
        }
        this._gateMap = map;
        for (const entry of this._cache.values()) {
            const server = entry.provider || (entry.source && entry.source.startsWith('mcp:') ? entry.source.slice(4) : '');
            if (server && server in map)
                entry.gateOpen = map[server];
        }
    }
    get size() {
        return this._cache.size;
    }
    /** Remove all tools by provider name. */
    removeByProvider(providerName) {
        const toRemove = [];
        for (const [name, entry] of this._cache) {
            if (entry.provider === providerName)
                toRemove.push(name);
        }
        for (const name of toRemove) {
            this.remove(name);
        }
        return toRemove.length;
    }
    // ── Embeddings ──
    /** Precompute embeddings for tools without one (single disk write). */
    async precomputeEmbeddings() {
        if (!this._embedding)
            return { embedded: 0, skipped: 0, failed: 0 };
        const available = await this._embedding.isAvailable();
        if (!available)
            return { embedded: 0, skipped: 0, failed: 0 };
        this._store.beginBatch();
        let embedded = 0, skipped = 0, failed = 0;
        try {
            for (const [, entry] of this._cache) {
                if (entry.embedding) {
                    skipped++;
                    continue;
                }
                try {
                    const text = entry.searchText || (0, schema_1.buildSearchText)(entry);
                    const vec = await this._embedding.embed(text);
                    if (vec.length > 0) {
                        entry.embedding = vec;
                        this._store.upsert(entry);
                        embedded++;
                    }
                    else {
                        failed++;
                    }
                }
                catch {
                    failed++;
                }
            }
        }
        finally {
            this._store.endBatch();
        }
        return { embedded, skipped, failed };
    }
    // ── Usage tracking ──
    /** Record tool usage + circuit breaker state. */
    recordUsage(name, success = true) {
        const entry = this._cache.get(name);
        if (!entry)
            return;
        entry.usageCount++;
        entry.lastUsedAt = new Date().toISOString();
        const alpha = 0.1;
        entry.successRate = entry.successRate * (1 - alpha) + (success ? 1 : 0) * alpha;
        // Circuit breaker tracking
        if (success) {
            entry.consecutiveFailures = 0;
        }
        else {
            entry.consecutiveFailures = (entry.consecutiveFailures || 0) + 1;
        }
        entry.updatedAt = new Date().toISOString();
        this._store.upsert(entry);
    }
    // ── Stats ──
    stats() {
        const bySource = {};
        const byCategory = {};
        let withEmbedding = 0;
        for (const entry of this._cache.values()) {
            bySource[entry.source] = (bySource[entry.source] || 0) + 1;
            byCategory[entry.category] = (byCategory[entry.category] || 0) + 1;
            if (entry.embedding)
                withEmbedding++;
        }
        return {
            total: this._cache.size,
            bySource,
            byCategory,
            withEmbedding,
            embeddingCoverage: this._cache.size > 0
                ? Math.round((withEmbedding / this._cache.size) * 100) + '%' : '0%',
        };
    }
    // ── Internal ──
    /** Convert SQLite row to tool entry */
    _rowToEntry(row) {
        return {
            name: row.name || '',
            description: row.description || '',
            source: row.source || 'unknown',
            category: row.category || 'misc',
            provider: row.provider || row.plugin_name || '',
            gateOpen: row.gate_open === 0 ? false : true,
            toolOpen: row.tool_open === 0 ? false : true,
            inputSchema: _parseJson(row.input_schema, null),
            triggers: _parseJson(row.triggers, []),
            zhDescription: row.zh_description || '',
            zhTriggers: _parseJson(row.zh_triggers, []),
            tags: _parseJson(row.tags, []),
            examples: _parseJson(row.examples, []),
            endpoint: row.endpoint || '',
            searchText: row.search_text || '',
            boostKeywords: row.boost_keywords || '',
            embedding: _parseJson(row.embedding, null),
            usageCount: row.usage_count || 0,
            successRate: (row.usage_count || 0) > 0 ? (row.success_rate ?? 0) : 0,
            consecutiveFailures: row.consecutive_failures || 0,
            lastUsedAt: row.last_used_at || null,
            registeredAt: row.registered_at || '',
            updatedAt: row.updated_at || '',
        };
    }
}
exports.Registry = Registry;
function _parseJson(str, fallback) {
    if (!str || str === '')
        return fallback;
    try {
        return JSON.parse(str);
    }
    catch {
        return fallback;
    }
}
//# sourceMappingURL=registry.js.map