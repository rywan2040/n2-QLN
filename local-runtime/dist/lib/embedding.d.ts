interface EmbeddingConfig {
    model?: string;
    endpoint?: string;
}
/**
 * Ollama-based local embedding engine.
 * Graceful degradation when unavailable — Stage 1+2 still work.
 */
export declare class Embedding {
    private model;
    private endpoint;
    dimensions: number | null;
    private _available;
    private _availableCheckedAt;
    constructor(config?: EmbeddingConfig);
    /** Check Ollama availability (TTL cached — re-checks every 5 minutes). */
    isAvailable(): Promise<boolean>;
    /** Generate vector embedding from text. */
    embed(text: string): Promise<number[]>;
    /** Batch embedding generation. */
    embedBatch(texts: string[]): Promise<number[][]>;
    /** Cosine similarity between two vectors. */
    cosineSimilarity(a: number[], b: number[]): number;
    /** @internal HTTP POST to Ollama API */
    private _post;
}
export {};
//# sourceMappingURL=embedding.d.ts.map