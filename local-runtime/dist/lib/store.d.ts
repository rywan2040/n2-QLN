import type { ToolEntry, SqlJsStatic } from '../types';
/**
 * Initialize sql.js WASM module (once per process).
 */
declare function initSqlJs(): Promise<SqlJsStatic>;
/**
 * QLN SQLite store.
 * Dedicated tool index DB — separated from Soul KV-Cache.
 *
 * File: {dataDir}/qln-tools.sqlite
 */
export declare class Store {
    private _dataDir;
    private _db;
    private _dbPath;
    private _batchMode;
    private _batchDirty;
    constructor(dataDir: string);
    /** Async init — load sql.js + open DB + create schema */
    init(): Promise<void>;
    /** Create tools + providers table schema */
    private _createSchema;
    /** Schema migration — safe ADD COLUMN (ignores if already exists) */
    private _migrateSchema;
    /**
     * Enter batch mode — suppresses per-upsert disk writes.
     * Call endBatch() when done to flush once.
     */
    beginBatch(): void;
    /**
     * Exit batch mode — flush to disk if any writes occurred.
     */
    endBatch(): void;
    /** Upsert a tool entry. */
    upsert(entry: ToolEntry): void;
    /** Remove a tool by name. */
    remove(name: string): boolean;
    /** Purge all tools by source (for re-sync). */
    purgeBySource(source: string): void;
    /** Load all tools from DB. */
    loadAll(): Record<string, unknown>[];
    /** Persist DB to disk */
    private _persist;
    /** Close connection */
    dispose(): void;
}
export { initSqlJs };
//# sourceMappingURL=store.d.ts.map