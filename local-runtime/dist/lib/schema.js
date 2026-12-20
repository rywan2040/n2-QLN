"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.createToolEntry = createToolEntry;
exports.buildSearchText = buildSearchText;
exports.extractTriggers = extractTriggers;
exports.inferCategory = inferCategory;
exports.tokenizeMixed = tokenizeMixed;
exports.containsCjk = containsCjk;
exports.buildZhTriggers = buildZhTriggers;
exports.serverNameFromSource = serverNameFromSource;
exports.isGateOpen = isGateOpen;
/** 服务器“门”：enabled=open（可搜可调），false=closed（缓存保留但不返回）。 */
function serverNameFromSource(source) {
    if (!source)
        return '';
    const s = String(source);
    if (s.startsWith('mcp:'))
        return s.slice(4);
    return '';
}
function isGateOpen(entry, gateMap) {
    if (entry && entry.toolOpen === false)
        return false;
    if (!gateMap)
        return entry ? entry.gateOpen !== false : true;
    const server = entry && entry.provider ? String(entry.provider) : serverNameFromSource(entry && entry.source);
    if (!server)
        return entry ? entry.gateOpen !== false : true;
    if (server in gateMap && gateMap[server] === false)
        return false;
    return entry ? entry.gateOpen !== false : true;
}
/**
 * Convert raw tool data to a normalized entry.
 */
function createToolEntry(raw) {
    return {
        name: raw.name || '',
        description: raw.description || '',
        source: raw.source || 'unknown',
        category: raw.category || 'misc',
        provider: raw.provider || raw.pluginName || raw.name || '',
        inputSchema: raw.inputSchema || null,
        triggers: raw.triggers || extractTriggers(raw.name, raw.description, raw.tags),
        zhDescription: raw.zhDescription || '',
        zhTriggers: raw.zhTriggers || [],
        tags: raw.tags || [],
        examples: raw.examples || [],
        endpoint: raw.endpoint || '',
        searchText: '',
        boostKeywords: raw.boostKeywords || '',
        usageCount: raw.usageCount || 0,
        successRate: typeof raw.successRate === 'number' ? raw.successRate : 0.0,
        gateOpen: typeof raw.gateOpen === 'boolean' ? raw.gateOpen : true,
        toolOpen: typeof raw.toolOpen === 'boolean' ? raw.toolOpen : true,
        consecutiveFailures: 0,
        lastUsedAt: raw.lastUsedAt || null,
        embedding: raw.embedding || null,
        registeredAt: raw.registeredAt || new Date().toISOString(),
        updatedAt: new Date().toISOString(),
    };
}
/**
 * Build searchable text from tool entry.
 * Used by Stage 2 (keyword matching) and Stage 3 (embedding generation).
 */
function buildSearchText(entry) {
    const parts = [
        entry.name,
        entry.description,
        entry.category,
        entry.provider,
    ];
    // Include schema parameter names and descriptions in both BM25 and embeddings.
    const props = entry.inputSchema && typeof entry.inputSchema === 'object' &&
        entry.inputSchema.properties && typeof entry.inputSchema.properties === 'object' &&
        !Array.isArray(entry.inputSchema.properties) ? entry.inputSchema.properties : {};
    for (const [paramName, paramInfo] of Object.entries(props)) {
        const label = paramName.replace(/_/g, ' ');
        const description = paramInfo && typeof paramInfo === 'object' && typeof paramInfo.description === 'string'
            ? `: ${paramInfo.description}` : '';
        parts.push(`${label}${description}`);
    }
    // boostKeywords gets double weight — it's a curated capability phrase
    if (entry.boostKeywords) {
        parts.push(entry.boostKeywords);
        parts.push(entry.boostKeywords); // intentional duplication for BM25 term frequency boost
    }
    if (entry.triggers?.length > 0)
        parts.push(entry.triggers.join(' '));
    // 中文侧文本（AIKUN 入库翻译生成；无翻译模型时为空，不影响英文路径）
    if (entry.zhDescription)
        parts.push(entry.zhDescription);
    if (entry.zhTriggers?.length > 0)
        parts.push(entry.zhTriggers.join(' '));
    if (entry.tags?.length > 0)
        parts.push(entry.tags.join(' '));
    if (entry.examples?.length > 0)
        parts.push(entry.examples.join(' '));
    return parts.filter(Boolean).join(' ').toLowerCase();
}
/**
 * Auto-extract trigger words from tool name/description.
 * Used by Stage 1 (exact matching).
 */
function extractTriggers(name, description = '', tags = []) {
    const triggers = [];
    if (name) {
        triggers.push(name);
        const parts = name.split(/[_\-\.]/);
        if (parts.length > 1)
            triggers.push(...parts);
    }
    if (description) {
        const firstWord = description.trim().split(/\s+/)[0]?.toLowerCase();
        if (firstWord && firstWord.length > 2 && !triggers.includes(firstWord)) {
            triggers.push(firstWord);
        }
    }
    if (tags && tags.length > 0) {
        for (const tag of tags) {
            if (tag.length > 2 && !triggers.includes(tag))
                triggers.push(tag);
        }
    }
    return [...new Set(triggers.filter(t => t.length > 1))];
}
/** 是否含 CJK 字符（中文查询走 bigram 分词的主要信号）。 */
function containsCjk(text) {
    return /[\u4e00-\u9fff]/.test(text || '');
}
/**
 * 中英混合分词：英文按空格/符号切且保留 >2 字符词，
 * 中文连续段额外切 2-gram（“创建拉取请求”→ 创建/建拉/拉取/取请/请求），
 * 使中文查询能命中已入库的 zhDescription/zhTriggers。
 */
function tokenizeMixed(query) {
    var q = (query || '').toLowerCase();
    var terms = q.split(/[\s_\-./]+/).filter(function (w) { return w.length > 2; });
    var cjkRuns = q.match(/[\u4e00-\u9fff]+/g) || [];
    for (var r = 0; r < cjkRuns.length; r++) {
        var run = cjkRuns[r];
        for (var i = 0; i + 2 <= run.length; i++)
            terms.push(run.slice(i, i + 2));
        if (run.length >= 3)
            terms.push(run);
    }
    return [...new Set(terms)];
}
/** 从中文描述生成中文触发词：抽 2-gram 高频片段，最多 12 个。 */
function buildZhTriggers(zhDescription, name) {
    if (!zhDescription)
        return [];
    var runs = zhDescription.match(/[\u4e00-\u9fff]{2,}/g) || [];
    var seen = new Set();
    var out = [];
    for (var r = 0; r < runs.length; r++) {
        var run = runs[r];
        if (run.length >= 2 && !seen.has(run) && out.length < 12) {
            seen.add(run);
            out.push(run);
        }
        for (var i = 0; i + 2 <= run.length && out.length < 12; i++) {
            var g = run.slice(i, i + 2);
            if (!seen.has(g)) {
                seen.add(g);
                out.push(g);
            }
        }
    }
    return out;
}
/** Infer category from tool name/source. */
function inferCategory(name, source = 'unknown') {
    const lower = (name || '').toLowerCase();
    if (lower.includes('screenshot') || lower.includes('capture') || lower.includes('record'))
        return 'capture';
    if (lower.includes('scroll') || lower.includes('tab') || lower.includes('read_page') || lower.includes('navigate'))
        return 'web';
    if (lower.includes('extract') || lower.includes('scrape') || lower.includes('parse'))
        return 'data';
    if (lower.includes('search') || lower.includes('ai') || lower.includes('query'))
        return 'ai';
    if (lower.includes('file') || lower.includes('write') || lower.includes('read'))
        return 'file';
    if (lower.includes('code') || lower.includes('compile') || lower.includes('lint'))
        return 'dev';
    if (source === 'mcp')
        return 'mcp';
    return 'misc';
}
//# sourceMappingURL=schema.js.map