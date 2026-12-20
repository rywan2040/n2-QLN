"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.Store = void 0;
exports.initSqlJs = initSqlJs;
// QLN — SQLite storage engine (pure JS via sql.js WASM). No native dependencies.
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
/** sql.js module singleton */
let _SQL = null;
/** sql.js init promise */
let _initPromise = null;
/**
 * Initialize sql.js WASM module (once per process).
 */
async function initSqlJs() {
    if (_SQL)
        return _SQL;
    if (_initPromise)
        return _initPromise;
    _initPromise = (async () => {
        // sql.js uses CJS export — require is needed here
        const initFn = require('sql.js');
        _SQL = await initFn();
        return _SQL;
    })();
    return _initPromise;
}
/**
 * QLN SQLite store.
 * Dedicated tool index DB — separated from Soul KV-Cache.
 *
 * File: {dataDir}/qln-tools.sqlite
 */
class Store {
    _dataDir;
    _db;
    _dbPath;
    _batchMode;
    _batchDirty;
    constructor(dataDir) {
        this._dataDir = dataDir;
        this._db = null;
        this._dbPath = path_1.default.join(dataDir, 'qln-tools.sqlite');
        this._batchMode = false;
        this._batchDirty = false;
    }
    /** Async init — load sql.js + open DB + create schema */
    async init() {
        const SQL = await initSqlJs();
        if (!fs_1.default.existsSync(this._dataDir)) {
            fs_1.default.mkdirSync(this._dataDir, { recursive: true });
        }
        if (fs_1.default.existsSync(this._dbPath)) {
            const buffer = fs_1.default.readFileSync(this._dbPath);
            this._db = new SQL.Database(buffer);
        }
        else {
            this._db = new SQL.Database();
        }
        this._createSchema();
    }
    /** Create tools + providers table schema */
    _createSchema() {
        this._db.run(`
      CREATE TABLE IF NOT EXISTS tools (
        name TEXT PRIMARY KEY,
        description TEXT DEFAULT '',
        source TEXT DEFAULT 'unknown',
        category TEXT DEFAULT 'misc',
        provider TEXT DEFAULT '',
        input_schema TEXT DEFAULT '{}',
        triggers TEXT DEFAULT '[]',
        tags TEXT DEFAULT '[]',
        examples TEXT DEFAULT '[]',
        endpoint TEXT DEFAULT '',
        search_text TEXT DEFAULT '',
        embedding TEXT DEFAULT '',
        usage_count INTEGER DEFAULT 0,
        success_rate REAL DEFAULT 0.0,
        registered_at TEXT DEFAULT (datetime('now')),
        updated_at TEXT DEFAULT (datetime('now'))
      )
    `);
        this._db.run(`CREATE INDEX IF NOT EXISTS idx_tools_source ON tools(source)`);
        this._db.run(`CREATE INDEX IF NOT EXISTS idx_tools_category ON tools(category)`);
        this._db.run(`
      CREATE TABLE IF NOT EXISTS providers (
        name TEXT PRIMARY KEY,
        version TEXT DEFAULT '1.0.0',
        description TEXT DEFAULT '',
        endpoint TEXT DEFAULT '',
        tool_count INTEGER DEFAULT 0,
        registered_at TEXT DEFAULT (datetime('now')),
        updated_at TEXT DEFAULT (datetime('now'))
      )
    `);
        this._migrateSchema();
    }
    /** Schema migration — safe ADD COLUMN (ignores if already exists) */
    _migrateSchema() {
        const addCol = (table, col, type, dflt) => {
            try {
                this._db.run(`ALTER TABLE ${table} ADD COLUMN ${col} ${type} DEFAULT ${dflt}`);
            }
            catch { /* column already exists */ }
        };
        addCol('tools', 'provider', 'TEXT', "''");
        addCol('tools', 'examples', 'TEXT', "'[]'");
        addCol('tools', 'endpoint', 'TEXT', "''");
        addCol('tools', 'last_used_at', 'TEXT', 'NULL');
        // v4.1.0: boostKeywords + Circuit Breaker
        addCol('tools', 'boost_keywords', 'TEXT', "''");
        addCol('tools', 'consecutive_failures', 'INTEGER', '0');
        // 入库翻译（Aikun zh）：中文描述 + 中文触发词
        addCol('tools', 'zh_description', 'TEXT', "''");
        addCol('tools', 'zh_triggers', 'TEXT', "'[]'");
        // 服务器门标志：1=开（可搜可调）/ 0=关（缓存保留，不返回）；关门不删行、不清向量/中文说明
        addCol('tools', 'gate_open', 'INTEGER', '1');
        // 单工具门标志（三级开关最里层）：只管这一个小功能，与服务器门独立
        addCol('tools', 'tool_open', 'INTEGER', '1');
        // Copy plugin_name → provider (if old schema has plugin_name)
        try {
            const cols = this._db.exec("PRAGMA table_info(tools)");
            if (cols.length > 0) {
                const colNames = cols[0].values.map(r => r[1]);
                if (colNames.includes('plugin_name') && colNames.includes('provider')) {
                    this._db.run("UPDATE tools SET provider = plugin_name WHERE provider = '' AND plugin_name != ''");
                }
            }
        }
        catch { /* table doesn't exist yet */ }
        try {
            this._db.run(`CREATE INDEX IF NOT EXISTS idx_tools_provider ON tools(provider)`);
        }
        catch { /* already exists */ }
    }
    /**
     * Enter batch mode — suppresses per-upsert disk writes.
     * Call endBatch() when done to flush once.
     */
    beginBatch() {
        this._batchMode = true;
        this._batchDirty = false;
    }
    /**
     * Exit batch mode — flush to disk if any writes occurred.
     */
    endBatch() {
        this._batchMode = false;
        if (this._batchDirty) {
            this._persist();
            this._batchDirty = false;
        }
    }
    /** Upsert a tool entry. */
    upsert(entry) {
        this._db.run(`
      INSERT INTO tools (name, description, source, category, provider, gate_open, tool_open,
        input_schema, triggers, tags, examples, endpoint, search_text, boost_keywords,
        zh_description, zh_triggers,
        embedding, usage_count, success_rate, consecutive_failures, last_used_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?, ?, ?, ?, ?, COALESCE(?, (SELECT embedding FROM tools WHERE name = ?)),
        ?, ?, ?, ?, datetime('now'))
      ON CONFLICT(name) DO UPDATE SET
        description = excluded.description,
        source = excluded.source,
        category = excluded.category,
        provider = excluded.provider,
        gate_open = excluded.gate_open,
        tool_open = excluded.tool_open,
        input_schema = excluded.input_schema,
        triggers = excluded.triggers,
        tags = excluded.tags,
        examples = excluded.examples,
        endpoint = excluded.endpoint,
        search_text = excluded.search_text,
        boost_keywords = excluded.boost_keywords,
        zh_description = excluded.zh_description,
        zh_triggers = excluded.zh_triggers,
        embedding = COALESCE(excluded.embedding, tools.embedding),
        usage_count = excluded.usage_count,
        success_rate = excluded.success_rate,
        consecutive_failures = excluded.consecutive_failures,
        last_used_at = excluded.last_used_at,
        updated_at = excluded.updated_at
    `, [
            entry.name, entry.description, entry.source, entry.category, entry.provider,
            entry.gateOpen === false ? 0 : 1,
            entry.toolOpen === false ? 0 : 1,
            JSON.stringify(entry.inputSchema), JSON.stringify(entry.triggers),
            JSON.stringify(entry.tags), JSON.stringify(entry.examples), entry.endpoint || '',
            entry.searchText, entry.boostKeywords || '',
            entry.zhDescription || '', JSON.stringify(entry.zhTriggers || []),
            entry.embedding ? JSON.stringify(entry.embedding) : null, entry.name,
            entry.usageCount, entry.successRate, entry.consecutiveFailures || 0,
            entry.lastUsedAt || null,
        ]);
        if (this._batchMode) {
            this._batchDirty = true;
        }
        else {
            this._persist();
        }
    }
    /** Remove a tool by name. */
    remove(name) {
        this._db.run('DELETE FROM tools WHERE name = ?', [name]);
        this._persist();
        return true;
    }
    /** Purge all tools by source (for re-sync). */
    purgeBySource(source) {
        this._db.run('DELETE FROM tools WHERE source = ?', [source]);
        this._persist();
    }
    /** 只翻门标志（关门不删缓存）：按 source 全表更新 gate_open 并落盘。 */
    setGateBySource(source, open01) {
        this._db.run('UPDATE tools SET gate_open = ? WHERE source = ?', [open01 ? 1 : 0, source]);
        this._persist();
    }
    /** Clear one embedding after its source search text changes. */
    clearEmbedding(name) {
        this._db.run('UPDATE tools SET embedding = NULL WHERE name = ?', [name]);
        this._persist();
    }
    /** 只翻单工具门标志（三级开关最里层）：按工具名更新 tool_open 并落盘，不动同服务器其他工具。 */
    setToolGateByName(name, open01) {
        this._db.run('UPDATE tools SET tool_open = ? WHERE name = ?', [open01 ? 1 : 0, name]);
        this._persist();
    }
    /** Load all tools from DB. */
    loadAll() {
        const results = this._db.exec('SELECT * FROM tools ORDER BY name');
        if (results.length === 0)
            return [];
        const cols = results[0].columns;
        return results[0].values.map(row => {
            const obj = {};
            cols.forEach((c, i) => { obj[c] = row[i]; });
            return obj;
        });
    }
    /** Persist DB to disk */
    _persist() {
        if (!this._db)
            return;
        const data = this._db.export();
        fs_1.default.writeFileSync(this._dbPath, Buffer.from(data));
    }
    /** Close connection */
    dispose() {
        if (this._db) {
            this._persist();
            this._db.close();
            this._db = null;
        }
    }
}
exports.Store = Store;
//# sourceMappingURL=store.js.map