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
exports.formatSearchResults = formatSearchResults;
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
/** Build a schema-valid example value for the invocation hint. */
function _exampleValue(schema) {
    if (!schema || typeof schema !== 'object') return null;
    if (schema.default !== undefined) return schema.default;
    if (Array.isArray(schema.enum) && schema.enum.length) return schema.enum[0];
    if (schema.type === 'object') return _exampleArgs(schema);
    if (schema.type === 'array') return [];
    if (schema.type === 'number' || schema.type === 'integer') return 0;
    if (schema.type === 'boolean') return false;
    return '<string>';
}
function _exampleArgs(schema) {
    const props = schema && typeof schema === 'object' && schema.properties && typeof schema.properties === 'object'
        ? schema.properties : {};
    const required = Array.isArray(schema?.required) ? schema.required : [];
    const args = {};
    for (const name of required) {
        if (Object.prototype.hasOwnProperty.call(props, name)) args[name] = _exampleValue(props[name]);
    }
    return args;
}
function _searchMatch(r) {
    const target = r.name || '';
    const source = String(r.source || '');
    const server = source.startsWith('mcp:') ? source.slice(4) : '';
    const prefix = server ? `mcp__${server}__` : '';
    const name = prefix && target.startsWith(prefix) ? target.slice(prefix.length) : target;
    const inputSchema = r.inputSchema && typeof r.inputSchema === 'object' ? r.inputSchema : { type: 'object', properties: {} };
    return {
        target, server, name, description: r.description || '', score: r.score,
        input_schema: inputSchema,
        invocation: { tool: 'n2_qln_call', arguments: { action: 'exec', tool: target, args: _exampleArgs(inputSchema) } },
        source, category: r.category || 'misc',
    };
}
/** Return the stable structured search contract used by search and low-confidence auto. */
function formatSearchResults(results, meta = {}) {
    return text(JSON.stringify({ matches: results.map(_searchMatch), ...meta }, null, 2));
}
/** Format low-confidence search-only result */
function formatAutoLowConfidence(query, results, timing) {
    return formatSearchResults(results, {
        auto: { executed: false, reason: 'low_confidence', query, top_score: results[0]?.score ?? null, threshold: exports.CONFIDENCE_THRESHOLD, timing },
    });
}
//# sourceMappingURL=qln-helpers.js.map