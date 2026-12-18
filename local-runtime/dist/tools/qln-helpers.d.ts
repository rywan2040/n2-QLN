import type { McpToolResponse } from '../types';
/** Max result text length before truncation */
export declare const MAX_RESULT_LENGTH = 4000;
/** Confidence threshold for auto-execution */
export declare const CONFIDENCE_THRESHOLD = 2;
/** Max fallback candidates in auto mode */
export declare const MAX_FALLBACK = 3;
export declare function text(msg: string): McpToolResponse;
export declare function error(message: string): McpToolResponse;
/** Format ranked list of tools by a numeric field */
export declare function formatTopList(items: Array<{
    name: string;
    value: number;
    detail: string;
}>, emptyMsg: string): string;
/** Format key-value breakdown (source/category counts) */
export declare function formatBreakdown(entries: Record<string, number>): string;
/** Format successful auto-execution result */
export declare function formatAutoSuccess(query: string, candidate: {
    name: string;
    score: number;
}, timing: {
    total: number;
}, execResult: {
    result: unknown;
    source: string;
    elapsed: number;
}, runnersUp: Array<{
    name: string;
    score: number;
}>, fallbackAttempts: Array<{
    name: string;
    error: string;
}>): McpToolResponse;
/** Format all-candidates-failed result */
export declare function formatAutoAllFailed(query: string, failedAttempts: Array<{
    name: string;
    error: string;
}>, remaining: Array<{
    name: string;
    score: number;
    description: string;
}>): McpToolResponse;
/** Format low-confidence search-only result */
export declare function formatAutoLowConfidence(query: string, results: Array<{
    name: string;
    score: number;
    source: string;
    category: string;
    description?: string;
    inputSchema?: unknown;
}>, timing: {
    total: number;
}): McpToolResponse;
//# sourceMappingURL=qln-helpers.d.ts.map