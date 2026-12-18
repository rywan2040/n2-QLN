"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.registerQlnCall = registerQlnCall;
// QLN MCP tool — n2_qln_call (unified tool: search/exec/create/update/delete/discover)
// Single entry point for all QLN operations. ~200 tokens in AI context.
const validator_1 = require("../lib/validator");
const qln_helpers_1 = require("./qln-helpers");
/** Build Zod schema for n2_qln_call input */
function _buildSchema(z) {
    return {
        action: z.enum(['search', 'exec', 'auto', 'stats', 'create', 'update', 'delete', 'inject', 'discover', 'servers', 'enable', 'disable', 'tools', 'tool_enable', 'tool_disable'])
            .describe('Action: search | exec | auto | stats | create | update | delete | inject | discover | servers（单MCP列表） | enable/disable（整MCP开/关） | tools（某MCP内单工具列表） | tool_enable/tool_disable（单工具开/关）'),
        query: z.string().optional().describe('[search] Natural language query'),
        topK: z.number().optional().describe('[search] Number of results (default: 5, max: 20)'),
        tool: z.string().optional().describe('[exec/update/delete] Tool name'),
        args: z.record(z.unknown()).optional().describe('[exec] Tool arguments (JSON object)'),
        name: z.string().optional().describe('[create/update] Tool name (unique identifier)'),
        description: z.string().optional().describe('[create/update] Tool description'),
        source: z.string().optional().describe('[create/update] Source: mcp, plugin, local'),
        category: z.string().optional().describe('[create/update] Category: web, data, file, dev, ai, capture, misc'),
        toolSchema: z.record(z.unknown()).optional().describe('[create/update] JSON Schema for tool input'),
        tags: z.array(z.string()).optional().describe('[create/update] Additional search tags'),
        provider: z.string().optional().describe('[create/update] Provider name'),
        examples: z.array(z.string()).optional().describe('[create/update] Usage examples'),
        endpoint: z.string().optional().describe('[create/update] Execution HTTP endpoint'),
        tools: z.array(z.record(z.unknown())).optional().describe('[inject] Array of tool objects for bulk registration'),
        servers: z.array(z.record(z.unknown())).optional().describe('[discover] MCP server configs: [{name, command, args}]'),
        command: z.string().optional().describe('[discover] Single server command shorthand'),
    };
}
/**
 * Register the unified n2_qln_call MCP tool.
 */
function registerQlnCall(server, z, router, executor, registry, discovery) {
    const DESCRIPTION = 'Query Layer Network — unified tool dispatcher. Search 1000+ tools, execute them, or manage the index. Actions: search, exec, auto (search+exec), stats, create, update, delete, inject, discover (scan MCP servers).';
    server.tool('n2_qln_call', DESCRIPTION, _buildSchema(z), async (rawParams) => {
        const params = rawParams;
        try {
            switch (params.action) {
                case 'search': return await _handleSearch(router, registry, params);
                case 'exec': return await _handleExec(executor, registry, discovery, params);
                case 'auto': return await _handleAuto(router, executor, registry, discovery, params);
                case 'stats': return _handleStats(router, registry, executor, discovery);
                case 'create': return await _handleCreate(registry, router, params);
                case 'update': return await _handleUpdate(registry, router, params);
                case 'delete': return await _handleDelete(registry, router, params);
                case 'inject': return _handleInject(registry, router, params);
                case 'discover': return await _handleDiscover(discovery, params);
                case 'servers': return _handleServers(discovery);
                case 'enable': return await _handleSetEnabled(discovery, params, true);
                case 'disable': return await _handleSetEnabled(discovery, params, false);
                case 'tools': return _handleTools(discovery, registry, params);
                case 'tool_enable': return _handleToolSetEnabled(registry, discovery, params, true);
                case 'tool_disable': return _handleToolSetEnabled(registry, discovery, params, false);
                default:
                    return (0, qln_helpers_1.error)(`Unknown action: ${params.action}`);
            }
        }
        catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            return (0, qln_helpers_1.error)(`QLN internal error: ${msg}. Try the action again or use raw tool calls as fallback.`);
        }
    });
}
// ── Action Handlers ──
/** Stats: registry + router + usage dashboard + circuit breaker */
function _handleStats(router, registry, executor, discovery) {
    const regStats = registry.stats();
    const routerStats = router.stats();
    const allTools = registry.getAll();
    const topUsed = allTools.filter(t => t.usageCount > 0)
        .sort((a, b) => b.usageCount - a.usageCount).slice(0, 10)
        .map(t => ({ name: t.name, value: t.usageCount, detail: `calls (${Math.round(t.successRate * 100)}% success)` }));
    const recentUsed = allTools.filter(t => t.lastUsedAt)
        .sort((a, b) => (b.lastUsedAt || '').localeCompare(a.lastUsedAt || '')).slice(0, 5)
        .map(t => `  ${t.name} — ${t.lastUsedAt}`).join('\n');
    const tripped = executor.getTrippedCircuits();
    const circuitLines = tripped.length > 0
        ? tripped.map(c => `  ⚡ ${c.name}: ${c.state} (${c.failures} failures)`).join('\n')
        : '  (all circuits healthy)';
    const unstable = allTools.filter(t => t.consecutiveFailures >= 2)
        .sort((a, b) => b.consecutiveFailures - a.consecutiveFailures).slice(0, 5)
        .map(t => `  ⚠️ ${t.name}: ${t.consecutiveFailures} consecutive failures`).join('\n');
    return (0, qln_helpers_1.text)(`📊 QLN Stats\n\n` +
        `Tools: ${regStats.total} | Embedding: ${regStats.embeddingCoverage}\n` +
        `BM25: ${routerStats.bm25.idfTerms} terms, avgDocLen ${routerStats.bm25.avgDocLen}\n` +
        `Vector: ${routerStats.vectorIndex.tools} indexed, ${routerStats.vectorIndex.dimension}d, ${routerStats.vectorIndex.memoryKB}KB\n\n` +
        `By source:\n${(0, qln_helpers_1.formatBreakdown)(regStats.bySource)}\n\n` +
        `By category:\n${(0, qln_helpers_1.formatBreakdown)(regStats.byCategory)}\n\n` +
        `Top used:\n${(0, qln_helpers_1.formatTopList)(topUsed, '(no usage data)')}\n\n` +
        `Recently used:\n${recentUsed || '  (none)'}\n\n` +
        `Circuit Breaker:\n${circuitLines}\n` +
        (unstable ? `\nUnstable tools:\n${unstable}` : ''));
}
/** Auto: search → pick top → exec → fallback chain. */
async function _handleAuto(router, executor, registry, discovery, { query, args, topK }) {
    if (!query)
        return (0, qln_helpers_1.error)('Missing required param: query');
    const k = Math.min(topK || 5, 20);
    const { results, timing } = await router.route(query, { topK: k });
    if (results.length === 0) {
        const stats = registry.stats();
        const cats = Object.entries(stats.byCategory).map(([c, n]) => `${c}(${n})`).join(', ');
        return (0, qln_helpers_1.text)(`[auto] No tools found for: "${query}" (${timing.total}ms)\n\nCategories [${stats.total}]: ${cats || 'none'}\n→ Try a different keyword.`);
    }
    if (results[0].score < qln_helpers_1.CONFIDENCE_THRESHOLD) {
        return (0, qln_helpers_1.formatAutoLowConfidence)(query, results, timing);
    }
    return await _execWithFallback(executor, registry, discovery, query, results, timing, args || {});
}
/** @internal Execute top candidates with fallback chain. */
async function _execWithFallback(executor, registry, discovery, query, results, timing, execArgs) {
    const candidates = results.filter(r => r.score >= qln_helpers_1.CONFIDENCE_THRESHOLD).slice(0, qln_helpers_1.MAX_FALLBACK);
    const failedAttempts = [];
    for (let i = 0; i < candidates.length; i++) {
        const candidate = candidates[i];
        try {
            const execResult = await _execOne(executor, discovery, registry, candidate.name, execArgs);
            registry.recordUsage(candidate.name, true);
            const runnersUp = results.slice(i + 1, i + 4);
            return (0, qln_helpers_1.formatAutoSuccess)(query, candidate, timing, execResult, runnersUp, failedAttempts);
        }
        catch (err) {
            registry.recordUsage(candidate.name, false);
            const msg = err instanceof Error ? err.message : String(err);
            failedAttempts.push({ name: candidate.name, error: msg.slice(0, 50) });
        }
    }
    const remaining = results.slice(candidates.length, candidates.length + 3)
        .map(r => ({ name: r.name, score: r.score, description: r.description || '' }));
    return (0, qln_helpers_1.formatAutoAllFailed)(query, failedAttempts, remaining);
}
/** Search tools by natural language query */
async function _handleSearch(router, registry, { query, topK }) {
    if (!query)
        return (0, qln_helpers_1.error)('Missing required param: query');
    try {
        const k = Math.min(topK || 5, 20);
        const { results, timing } = await router.route(query, { topK: k });
        if (results.length === 0) {
            const stats = registry.stats();
            const categories = Object.entries(stats.byCategory)
                .map(([cat, count]) => `${cat}(${count})`)
                .join(', ');
            return (0, qln_helpers_1.text)(`No tools found for: "${query}" (${timing.total}ms)\n\n` +
                `Available categories [${stats.total} tools]: ${categories || 'none'}\n` +
                `→ Try a different keyword, or check available categories above.`);
        }
        const lines = results.map((r, i) => {
            const schemaHint = r.inputSchema
                ? ` | args: ${JSON.stringify(Object.keys(r.inputSchema?.['properties'] ?? r.inputSchema ?? {}))}`
                : '';
            return `${i + 1}. **${r.name}** (${r.score}) [${r.source}/${r.category}]${schemaHint}\n   ${r.description || '(no description)'}`;
        });
        const top = results[0];
        const hint = `\n→ Execute: n2_qln_call(action: "exec", tool: "${top.name}", args: {})`;
        return (0, qln_helpers_1.text)(`Route "${query}" (${timing.total}ms, stages: T${timing.stage1}+K${timing.stage2}+S${timing.stage3}ms):\n\n` +
            `${lines.join('\n\n')}${hint}`);
    }
    catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        return (0, qln_helpers_1.error)(`Search failed: ${msg}`);
    }
}
/** Unified execution: local handler OR live MCP client (tools discovered via discover). */
async function _execOne(executor, discovery, registry, toolName, args) {
    // 三级最里层：单工具关门时直接挡住并说明（缓存保留，tool_enable 即可恢复）；本地工具同样适用
    if (registry && typeof registry.get === 'function') {
        const ent = registry.get(toolName);
        if (ent && ent.toolOpen === false) {
            const e = new Error(`工具小门未打开: "${toolName}" 已单独关门（同 MCP 其他工具不受影响，缓存保留）。用 n2_qln_call(action:"tool_enable", tool:"${toolName}") 开门后重试。`);
            e.__qlnConfigError = true;
            throw e;
        }
    }
    if (toolName.startsWith('mcp__') && discovery) {
        const parts = toolName.split('__');
        const serverName = parts[1];
        const mcpTool = parts.slice(2).join('__');
        // 门：关了就不调，并明确告诉用户门没开（缓存还在，enable 即可恢复）
        if (typeof discovery.isGateOpen === 'function' && !discovery.isGateOpen(serverName)) {
            const e = new Error(`MCP 门未打开: "${serverName}" 已关门（工具缓存已保留不删除）。用 n2_qln_call(action:"enable", name:"${serverName}") 开门后重试。`);
            e.__qlnConfigError = true;
            throw e;
        }
        const client = discovery.getClient(serverName);
        if (!client) {
            const e = new Error(`MCP server "${serverName}" not connected. Re-run discover for: ${serverName}`);
            e.__qlnConfigError = true;
            throw e;
        }
        const res = await client.callTool({ name: mcpTool, arguments: args || {} });
        const text = (res.content || []).map(c => (c.text || '')).join('\n');
        return { result: text, source: `mcp:${serverName}`, elapsed: 0, isError: !!res.isError };
    }
    return await executor.exec(toolName, args || {});
}
/** Execute a tool by name */
async function _handleExec(executor, registry, discovery, { tool: toolName, args }) {
    if (!toolName)
        return (0, qln_helpers_1.error)('Missing required param: tool');
    try {
        const execRes = await _execOne(executor, discovery, registry, toolName, args || {});
        const result = execRes.result;
        const source = execRes.source;
        const elapsed = execRes.elapsed;
        if (execRes.isError) {
            registry.recordUsage(toolName, false);
            return { content: [{ type: 'text', text: `\u274c [${toolName}] failed: ${result}` }], isError: true };
        }
        registry.recordUsage(toolName, true);
        const resultStr = typeof result === 'string'
            ? result
            : JSON.stringify(result, null, 2);
        const truncated = resultStr.length > qln_helpers_1.MAX_RESULT_LENGTH
            ? resultStr.substring(0, qln_helpers_1.MAX_RESULT_LENGTH) + '\n... (truncated)'
            : resultStr;
        return (0, qln_helpers_1.text)(`✅ [${toolName}] (${source}, ${elapsed}ms):\n${truncated}`);
    }
    catch (err) {
        registry.recordUsage(toolName, false);
        const msg = err instanceof Error ? err.message : String(err);
        return { content: [{ type: 'text', text: `❌ [${toolName}] failed: ${msg}` }], isError: true };
    }
}
/** Create (register) a new tool — with enforced validation */
async function _handleCreate(registry, router, params) {
    const validation = (0, validator_1.validateToolEntry)(params, registry);
    if (!validation.valid) {
        return { content: [{ type: 'text', text: (0, validator_1.formatValidationErrors)(validation.errors) }], isError: true };
    }
    try {
        const entry = registry.register({
            name: params.name,
            description: params.description,
            source: params.source || 'local',
            category: params.category || undefined,
            provider: params.provider || '',
            inputSchema: params.toolSchema,
            tags: params.tags,
            examples: params.examples || [],
            endpoint: params.endpoint || '',
        });
        const indexResult = router.buildIndex();
        const warnings = validation.errors.filter(e => e.severity === 'warning');
        const warnMsg = warnings.length > 0
            ? `\n${(0, validator_1.formatValidationErrors)(warnings)}`
            : '';
        return (0, qln_helpers_1.text)(`✅ Created: ${entry.name} [${entry.source}/${entry.category}]\n` +
            `Provider: ${entry.provider || '(none)'}\n` +
            `Triggers: ${entry.triggers.join(', ')}\n` +
            `Examples: ${entry.examples.length}\n` +
            `Index: ${indexResult.indexed} tools, ${indexResult.categories} categories${warnMsg}`);
    }
    catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        return (0, qln_helpers_1.error)(`Create failed: ${msg}`);
    }
}
/** Update an existing tool — with validation */
async function _handleUpdate(registry, router, params) {
    const toolName = params.tool || params.name;
    if (!toolName)
        return (0, qln_helpers_1.error)('Missing required param: tool (or name)');
    const existing = registry.get(toolName);
    if (!existing)
        return (0, qln_helpers_1.error)(`Tool not found: ${toolName}`);
    const validation = (0, validator_1.validateUpdateEntry)(params, existing);
    if (!validation.valid) {
        return { content: [{ type: 'text', text: (0, validator_1.formatValidationErrors)(validation.errors) }], isError: true };
    }
    try {
        const entry = registry.register({
            name: toolName,
            description: params.description || existing.description,
            source: params.source || existing.source,
            category: params.category || existing.category,
            provider: params.provider || existing.provider,
            inputSchema: params.toolSchema || existing.inputSchema,
            tags: params.tags || existing.tags,
            examples: params.examples || existing.examples,
            endpoint: params.endpoint || existing.endpoint,
        });
        const indexResult = router.buildIndex();
        return (0, qln_helpers_1.text)(`✅ Updated: ${entry.name} [${entry.source}/${entry.category}]\n` +
            `Provider: ${entry.provider || '(none)'}\n` +
            `Triggers: ${entry.triggers.join(', ')}\n` +
            `Index: ${indexResult.indexed} tools, ${indexResult.categories} categories`);
    }
    catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        return (0, qln_helpers_1.error)(`Update failed: ${msg}`);
    }
}
/** Delete tool(s) — by name or by provider */
async function _handleDelete(registry, router, params) {
    const toolName = params.tool || params.name;
    // Provider-level delete
    if (params.provider && !toolName) {
        const count = registry.removeByProvider(params.provider);
        if (count === 0)
            return (0, qln_helpers_1.error)(`No tools found for provider: ${params.provider}`);
        const indexResult = router.buildIndex();
        return (0, qln_helpers_1.text)(`✅ Deleted ${count} tools from provider: ${params.provider}\n` +
            `Index: ${indexResult.indexed} tools, ${indexResult.categories} categories`);
    }
    // Single tool delete
    if (!toolName)
        return (0, qln_helpers_1.error)('Missing required param: tool (or name). For bulk delete, use provider param.');
    const removed = registry.remove(toolName);
    if (!removed)
        return (0, qln_helpers_1.error)(`Tool not found: ${toolName}`);
    const indexResult = router.buildIndex();
    return (0, qln_helpers_1.text)(`✅ Deleted: ${toolName}\n` +
        `Index: ${indexResult.indexed} tools, ${indexResult.categories} categories`);
}
/** Inject: bulk register tools from array (e.g. MCP server boot) */
function _handleInject(registry, router, { tools, source, provider }) {
    if (!tools || !Array.isArray(tools) || tools.length === 0) {
        return (0, qln_helpers_1.error)('Missing required param: tools (array of tool objects with at least "name" and "description")');
    }
    let registered = 0;
    let skipped = 0;
    const errors = [];
    for (const raw of tools) {
        try {
            if (!raw.name || typeof raw.name !== 'string') {
                skipped++;
                errors.push(`Skipped: missing name`);
                continue;
            }
            registry.register({
                name: raw.name,
                description: raw.description || '',
                source: raw.source || source || 'local',
                category: raw.category || undefined,
                provider: raw.provider || provider || '',
                inputSchema: raw.inputSchema || null,
                tags: raw.tags || [],
                examples: raw.examples || [],
                endpoint: raw.endpoint || '',
            });
            registered++;
        }
        catch (err) {
            skipped++;
            const msg = err instanceof Error ? err.message : String(err);
            errors.push(`${raw.name || '?'}: ${msg}`);
        }
    }
    const indexResult = router.buildIndex();
    const errorMsg = errors.length > 0
        ? `\n\nWarnings (${errors.length}):\n${errors.slice(0, 5).join('\n')}${errors.length > 5 ? `\n... and ${errors.length - 5} more` : ''}`
        : '';
    return (0, qln_helpers_1.text)(`✅ Injected: ${registered}/${tools.length} tools` +
        `${skipped > 0 ? ` (${skipped} skipped)` : ''}\n` +
        `Source: ${source || 'local'} | Provider: ${provider || '(none)'}\n` +
        `Index: ${indexResult.indexed} tools, ${indexResult.categories} categories${errorMsg}`);
}
// ── MCP Auto-Discovery ──
/** 控制台：列出 NQ 托管的全部下游 MCP 及开关状态（Hermes UI 里看不到的开关在这里管）。 */
function _handleServers(discovery) {
    if (!discovery || typeof discovery.listServers !== 'function') {
        return (0, qln_helpers_1.error)('MCP control plane not initialized.');
    }
    const list = discovery.listServers();
    if (list.length === 0) {
        return (0, qln_helpers_1.text)('🎛️ QLN Servers\n\n（无托管服务器 — Hermes 里加 MCP 或编辑 servers.local.js 后重启 NQ 将自动认领）');
    }
    const lines = list.map(s => {
        const sw = s.enabled ? '🟢 on ' : '⚪ off';
        const conn = s.connected ? '已连接' : s.status;
        return `  ${sw} ${s.name} [${s.origin}/${s.transport}] tools=${s.toolCount} ${conn}${s.error ? ' err=' + s.error : ''}\n     ${String(s.target || '').slice(0, 120)}`;
    }).join('\n');
    return (0, qln_helpers_1.text)(`🎛️ QLN Servers（${list.filter(s => s.enabled).length}/${list.length} 开）\n\n${lines}\n\n开关： n2_qln_call(action:"disable", name:"<服务器名>") / (action:"enable", name:"<服务器名>")，自动落盘不用重启 Hermes`);
}
/** 控制台开关：enable/disable 某个下游（关门只翻标志不删缓存，开门重连+重发现）。 */
async function _handleSetEnabled(discovery, params, enabled) {
    if (!discovery || typeof discovery.setEnabled !== 'function') {
        return (0, qln_helpers_1.error)('MCP control plane not initialized.');
    }
    const serverName = params.name || params.tool;
    if (!serverName) return (0, qln_helpers_1.error)(`Missing required param: name（服务器名）. 例：{"action":"${enabled ? 'enable' : 'disable'}","name":"github"}`);
    const r = await discovery.setEnabled(serverName, enabled);
    if (!r.ok && !enabled) return (0, qln_helpers_1.error)(r.error || `disable failed: ${serverName}`);
    if (!r.ok && enabled && r.status) {
        return (0, qln_helpers_1.text)(`⚠️ enable ${r.name}: ${r.status} — ${r.error || '连接失败'}\n状态已落盘，服务恢复后重试 enable 或重启 NQ。`);
    }
    if (!r.ok) return (0, qln_helpers_1.error)(r.error || `setEnabled failed: ${serverName}`);
    return (0, qln_helpers_1.text)(enabled
        ? `✅ 已开门 ${r.name}：${r.toolCount} 个工具已索引（状态已落盘，缓存不丢）`
        : `⏸️ 已关门 ${r.name}：连接已断开，${r.cachedTools != null ? r.cachedTools : r.toolCount} 个工具缓存保留（向量/中文说明不丢，不重建索引），搜索与调用将明确提示门未开`);
}
/** 三级一览：某 MCP 里面的单工具清单（服务器门 + 单工具门各自状态）。 */
function _handleTools(discovery, registry, params) {
    const serverName = params.name || params.provider || params.server || '';
    let rows = [];
    if (discovery && typeof discovery.listTools === 'function') {
        rows = discovery.listTools(serverName || undefined);
    } else if (registry && typeof registry.getAll === 'function') {
        const all = registry.getAll();
        rows = (serverName ? all.filter(t => t.provider === serverName || t.source === 'mcp:' + serverName) : all)
            .sort((a, b) => a.name.localeCompare(b.name))
            .map(t => ({ name: t.name, server: t.provider || '', serverOpen: t.gateOpen !== false, toolOpen: t.toolOpen !== false, effectiveOpen: t.gateOpen !== false && t.toolOpen !== false, description: (t.description || '').slice(0, 120) }));
    }
    if (rows.length === 0) {
        return (0, qln_helpers_1.text)(serverName
            ? '🔧 工具清单（' + serverName + ')\n\n（该服务器下没有已索引工具。先看 servers 清单，或等发现完成。）'
            : '🔧 工具清单\n\n（无已索引工具。用 tools 动作加 name 过滤服务器。）');
    }
    const openCount = rows.filter(r => r.effectiveOpen).length;
    const lines = rows.map(r => {
        const eff = r.effectiveOpen ? '🟢 可用' : '⚪ 已关门';
        const detail = !r.serverOpen ? '服务器门关' : (!r.toolOpen ? '单工具门关' : '两门皆开');
        return '  ' + eff + ' ' + r.name + ' [' + (r.server || '?') + '] (' + detail + ')\n     ' + (r.description || '');
    }).join('\n');
    const scope = serverName ? '（' + serverName + '）' : '（全部）';
    return (0, qln_helpers_1.text)('🔧 Tools ' + scope + ' — ' + openCount + '/' + rows.length + ' 可用\n\n' + lines + '\n\n单工具开关： tool_disable/tool_enable，只关这一个不影响同 MCP 其他工具，缓存保留');
}
/** 三级最里层开关：单工具开/关（只翻 toolOpen，不删缓存、不动服务器门）。 */
function _handleToolSetEnabled(registry, discovery, params, enabled) {
    const toolName = params.tool || params.name;
    if (!toolName) return (0, qln_helpers_1.error)('Missing required param: tool（完整工具名）. 例：tool_disable + tool=mcp__github__create_pull_request');
    let r = null;
    if (registry && typeof registry.setToolGate === 'function') {
        r = registry.setToolGate(toolName, enabled);
    } else if (discovery && typeof discovery.setToolGate === 'function') {
        r = discovery.setToolGate(toolName, enabled);
    }
    if (!r) return (0, qln_helpers_1.error)('Tool gate control not initialized.');
    if (!r.ok) return (0, qln_helpers_1.error)(r.error || 'tool gate failed: ' + toolName);
    return (0, qln_helpers_1.text)(enabled
        ? '✅ 已开单工具门 ' + r.name + '（服务器 ' + (r.server || '?') + '；若服务器门仍关，需整MCP开门才可用）'
        : '⏸️ 已关单工具门 ' + r.name + '（服务器 ' + (r.server || '?') + ' 其他工具不受影响，缓存保留）');
}
/** Discover: scan MCP servers and auto-index their tools */
async function _handleDiscover(discovery, { servers, name, command, args }) {
    if (!discovery) {
        return (0, qln_helpers_1.error)('MCP Auto-Discovery not initialized. Pass McpDiscovery instance to registerQlnCall().');
    }
    const serverConfigs = _buildDiscoverConfigs(servers, name, command, args);
    if (!serverConfigs) {
        return (0, qln_helpers_1.error)('Missing params for discover. Provide:\n  servers: [{name, command, args}]\n  or: name + command + args');
    }
    for (const cfg of serverConfigs) {
        if (!cfg.name || !cfg.command)
            return (0, qln_helpers_1.error)(`Invalid config: name and command required. Got: ${JSON.stringify(cfg)}`);
        if (!cfg.args)
            cfg.args = [];
    }
    const result = await discovery.discoverAll(serverConfigs);
    return _formatDiscoverResult(result);
}
/** @internal Parse discover params into server configs. */
function _buildDiscoverConfigs(servers, name, command, args) {
    if (servers && Array.isArray(servers))
        return servers;
    if (command) {
        return [{ name: name || 'default', command, args: (args ? Object.values(args).map(String) : []) }];
    }
    return null;
}
/** @internal Format discovery results for MCP response. */
function _formatDiscoverResult(result) {
    const lines = result.servers.map(s => {
        if (s.status === 'success') {
            const list = s.tools.length <= 10 ? s.tools.join(', ') : s.tools.slice(0, 10).join(', ') + ` ... +${s.tools.length - 10} more`;
            return `  ✅ ${s.server}: ${s.toolCount} tools (${s.elapsed}ms)\n     ${list}`;
        }
        return `  ❌ ${s.server}: ${s.status} — ${s.error || 'unknown'} (${s.elapsed}ms)`;
    }).join('\n');
    return (0, qln_helpers_1.text)(`🔍 MCP Auto-Discovery Complete\n\nServers: ${result.servers.length} | Tools: ${result.registered} (${result.elapsed}ms)\n\n${lines}\n\n→ Search: n2_qln_call(action: "search", query: "...")`);
}
//# sourceMappingURL=qln-call.js.map