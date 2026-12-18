import type { ToolEntry, VectorBuildResult, VectorStats } from '../types';
/**
 * Vector index — Float32Array matrix + category centroid partitioned search.
 *
 * Scaling:
 *   100 tools → ~1ms
 *   1,000 tools → ~3ms
 *   10,000 tools → ~5ms (centroid hierarchy)
 */
export declare class VectorIndex {
    private _matrix;
    private _names;
    private _dim;
    private _count;
    private _centroids;
    private _partitions;
    private _built;
    constructor();
    /**
     * Build vector index from tool entries.
     * Only indexes tools with embeddings, computes per-category centroids.
     */
    build(tools: ToolEntry[]): VectorBuildResult;
    /**
     * Centroid hierarchy search — top-K categories → scan within partition.
     */
    search(queryVec: number[], topK?: number, topCategories?: number): Array<{
        name: string;
        score: number;
    }>;
    stats(): VectorStats;
    /** Reset index */
    reset(): void;
    /** Cosine similarity */
    private _cosineSim;
}
//# sourceMappingURL=vector-index.d.ts.map