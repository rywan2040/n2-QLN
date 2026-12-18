import type { Store } from './store';
import type { Embedding } from './embedding';
import type { ToolEntry, RawToolEntry, RegistryStats, EmbeddingPrecomputeResult } from '../types';
/**
 * Tool registry — in-memory cache (Map) + SQLite persistence.
 * Designed for up to 1000 tools.
 */
export declare class Registry {
    private _store;
    private _embedding;
    private _cache;
    constructor(store: Store, embedding?: Embedding | null);
    /** Load all entries from SQLite into memory cache */
    load(): void;
    /**
     * Register a tool (update if exists, preserve existing stats).
     */
    register(raw: RawToolEntry): ToolEntry;
    /** Batch register tools (single disk write at the end). */
    registerBatch(tools: RawToolEntry[]): number;
    /** Remove a tool. */
    remove(name: string): boolean;
    /** Purge all tools by source (for re-sync). */
    purgeBySource(source: string): number;
    get(name: string): ToolEntry | null;
    getAll(): ToolEntry[];
    get size(): number;
    /** Remove all tools by provider name. */
    removeByProvider(providerName: string): number;
    /** Precompute embeddings for tools without one (single disk write). */
    precomputeEmbeddings(): Promise<EmbeddingPrecomputeResult>;
    /** Record tool usage + circuit breaker state. */
    recordUsage(name: string, success?: boolean): void;
    stats(): RegistryStats;
    /** Convert SQLite row to tool entry */
    private _rowToEntry;
}
//# sourceMappingURL=registry.d.ts.map