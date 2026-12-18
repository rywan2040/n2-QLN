"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.MAX_FALLBACK = exports.CONFIDENCE_THRESHOLD = exports.MAX_RESULT_LENGTH = void 0;
exports.text = text;
exports.error = error;
exports.formatTopList = formatTopList;
exports.formatBreakdown = formatBreakdown;
exports.formatAutoSuccess = formatAutoSuccess;
exports.formatAutoAllFailed = formatAutoAllFailed;
exports.formatAutoLowConfidence = formatAutoLowConfidence;
// ── Constants ──
/** Max result text length before truncation */
exports.MAX_RESULT_LENGTH = 4000;
/** Confidence threshold for auto-execution */
exports.CONFIDENCE_THRESHOLD = 2.0;
/** Max fallback candidates in auto mode */
exports.MAX_FALLBACK = 3;
// ── Response Helpers ──
function text(msg) {
    return { content: [{ type: 'text', text: msg }] };
}
function error(message) {
    return { content: [{ type: 'text', text: `⚠️ ${message}` }], isError: true };
}
// ── Stats Formatters ──
/** Format ranked list of tools by a numeric field */
function formatTopList(items, emptyMsg) {
    if (items.length === 0)
        return `  ${emptyMsg}`;
    return items.map((t, i) => `  ${i + 1}. ${t.name} — ${t.value} ${t.detail}`).join('\n');
}
/** Format key-value breakdown (source/category counts) */
function formatBreakdown(entries) {
    return Object.entries(entries)
        .sort((a, b) => b[1] - a[1])
        .map(([key, count]) => `  ${key}: ${count}`)
        .join('\n') || '  (none)';
}
// ── Auto Result Formatters ──
/** Format successful auto-execution result */
function formatAutoSuccess(query, candidate, timing, execResult, runnersUp, fallbackAttempts) {
    const resultStr = typeof execResult.result === 'string'
        ? execResult.result
        : JSON.stringify(execResult.result, null, 2);
    const truncated = resultStr.length > exports.MAX_RESULT_LENGTH
        ? resultStr.substring(0, exports.MAX_RESULT_LENGTH) + '\n... (truncated)'
        : resultStr;
    const altHint = runnersUp.length > 0
        ? `\n\nAlternatives: ${runnersUp.map(r => `${r.name}(${r.score})`).join(', ')}`
        : '';
    const fallbackHint = fallbackAttempts.length > 0
        ? `\n⚡ Fallback: ${fallbackAttempts.map(f => `${f.name}(${f.error})`).join(' → ')} → **${candidate.name}**`
        : '';
    return text(`[auto] "${query}" → **${candidate.name}** (score: ${candidate.score}, ` +
        `${timing.total}ms search + ${execResult.elapsed}ms exec, ${execResult.source})${fallbackHint}\n\n` +
        `${truncated}${altHint}`);
}
/** Format all-candidates-failed result */
function formatAutoAllFailed(query, failedAttempts, remaining) {
    const failedSummary = failedAttempts
        .map((f, i) => `${i + 1}. ${f.name}: ${f.error}`)
        .join('\n');
    const remainingLines = remaining
        .map((r, i) => `${i + 1}. **${r.name}** (${r.score}) — ${r.description || '(no description)'}`)
        .join('\n');
    return {
        content: [{
                type: 'text',
                text: `[auto] All ${failedAttempts.length} candidates failed for "${query}":\n${failedSummary}\n\n` +
                    (remainingLines ? `Other options:\n${remainingLines}\n\n` : '') +
                    `→ Try: n2_qln_call(action: "search", query: "${query}")`,
            }],
        isError: true,
    };
}
/** Format low-confidence search-only result */
function formatAutoLowConfidence(query, results, timing) {
    const lines = results.map((r, i) => {
        const schemaHint = r.inputSchema
            ? ` | args: ${JSON.stringify(Object.keys(r.inputSchema?.['properties'] ?? r.inputSchema ?? {}))}`
            : '';
        return `${i + 1}. **${r.name}** (${r.score}) [${r.source}/${r.category}]${schemaHint}\n   ${r.description || '(no description)'}`;
    });
    return text(`[auto] Low confidence — returning search results instead (top: ${results[0]?.score}, threshold: ${exports.CONFIDENCE_THRESHOLD})\n\n` +
        `Route "${query}" (${timing.total}ms):\n\n${lines.join('\n\n')}\n\n` +
        `→ Execute manually: n2_qln_call(action: "exec", tool: "${results[0]?.name}", args: {})`);
}
//# sourceMappingURL=qln-helpers.js.map