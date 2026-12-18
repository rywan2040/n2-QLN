import type { Registry } from './registry';
import type { VectorIndex } from './vector-index';
import type { Embedding } from './embedding';
import type { SearchResult, SearchTiming, RouterStats } from '../types';
/**
 * 3-Stage search engine.
 *
 * Score formula:
 *   final = (trigger×3.0 + bm25_keyword×1.0 + semantic×2.0
 *         + log2(usageCount+1)×0.5 + successRate×1.0) × sourceWeight
 */
export declare class Router {
    private _registry;
    private _vectorIndex;
    private _embedding;
    private _k1;
    private _b;
    private _idfCache;
    private _avgDocLen;
    private _idfDirty;
    private _sourceWeights;
    constructor(registry: Registry, vectorIndex: VectorIndex, embedding?: Embedding | null, sourceWeights?: Record<string, number>);
    /**
     * Route natural language query to tools.
     */
    route(query: string, options?: {
        topK?: number;
        threshold?: number;
    }): Promise<{
        results: SearchResult[];
        timing: SearchTiming;
    }>;
    /** Stage 1: Trigger word exact match. Weight: 3.0 */
    private _stage1TriggerMatch;
    /** Stage 2: BM25 keyword search. Weight: 1.0 */
    private _stage2BM25;
    /** Calculate BM25 score for a query against a document. */
    private _bm25Score;
    /**
     * Build IDF cache from all registered tools.
     * IDF(term) = ln((N - n(t) + 0.5) / (n(t) + 0.5) + 1)
     */
    private _buildIDF;
    /** Tokenize query string into search terms. */
    private _tokenize;
    /** Stage 3: Semantic vector search. Weight: 2.0 */
    private _stage3SemanticSearch;
    /** Merge all stage results + usage/success bonus + recency decay → ranking */
    private _mergeAndRank;
    /** 5% Explorer: append least-used tool as bonus slot (never replaces regular results) */
    private _injectExplorer;
    /** Build vector index and refresh IDF cache */
    buildIndex(): {
        indexed: number;
        categories: number;
        dimension: number;
    };
    /** Mark IDF cache as dirty (call after tool registration changes) */
    invalidateIDF(): void;
    private _getOrCreate;
    stats(): RouterStats;
}
//# sourceMappingURL=router.d.ts.map