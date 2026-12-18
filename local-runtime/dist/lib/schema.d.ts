import type { ToolEntry, RawToolEntry } from '../types';
/**
 * Convert raw tool data to a normalized entry.
 */
export declare function createToolEntry(raw: RawToolEntry): ToolEntry;
/**
 * Build searchable text from tool entry.
 * Used by Stage 2 (keyword matching) and Stage 3 (embedding generation).
 */
export declare function buildSearchText(entry: ToolEntry): string;
/**
 * Auto-extract trigger words from tool name/description.
 * Used by Stage 1 (exact matching).
 */
export declare function extractTriggers(name: string, description?: string, tags?: string[]): string[];
/**
 * Infer category from tool name/source.
 */
export declare function inferCategory(name: string, source?: string): string;
//# sourceMappingURL=schema.d.ts.map