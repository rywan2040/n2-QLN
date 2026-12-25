#!/usr/bin/env node
'use strict';

// Replayable, guarded patches for the dist-only NQ build. Each target gets a
// one-time backup before its first mutation; rerunning is idempotent.
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const backups = [];

function patchFile(relative, replacements) {
  const file = path.join(ROOT, relative);
  let text = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  const backup = `${file}.bak-contract`;
  if (!fs.existsSync(backup)) {
    fs.copyFileSync(file, backup);
    backups.push(backup);
  }
  for (const [oldText, newText] of replacements) {
    if (text.includes(newText)) continue;
    const count = text.split(oldText).length - 1;
    if (count !== 1) {
      throw new Error(`${relative}: expected one occurrence, found ${count}: ${oldText.slice(0, 100)}`);
    }
    text = text.replace(oldText, newText);
  }
  fs.writeFileSync(file, text);
}

patchFile('dist/lib/schema.js', [
  [
    "        successRate: typeof raw.successRate === 'number' ? raw.successRate : 1.0,",
    "        successRate: typeof raw.successRate === 'number' ? raw.successRate : 0.0,",
  ],
  [
    "    // boostKeywords gets double weight — it's a curated capability phrase\n    if (entry.boostKeywords) {",
    "    // Include schema parameter names and descriptions in both BM25 and embeddings.\n    const props = entry.inputSchema && typeof entry.inputSchema === 'object' &&\n        entry.inputSchema.properties && typeof entry.inputSchema.properties === 'object' &&\n        !Array.isArray(entry.inputSchema.properties) ? entry.inputSchema.properties : {};\n    for (const [paramName, paramInfo] of Object.entries(props)) {\n        const label = paramName.replace(/_/g, ' ');\n        const description = paramInfo && typeof paramInfo === 'object' && typeof paramInfo.description === 'string'\n            ? `: ${paramInfo.description}` : '';\n        parts.push(`${label}${description}`);\n    }\n    // boostKeywords gets double weight — it's a curated capability phrase\n    if (entry.boostKeywords) {",
  ],
]);

patchFile('dist/lib/store.js', [
  [
    "        success_rate REAL DEFAULT 1.0,",
    "        success_rate REAL DEFAULT 0.0,",
  ],
  [
    "    /** 只翻单工具门标志（三级开关最里层）：按工具名更新 tool_open 并落盘，不动同服务器其他工具。 */\n    setToolGateByName(name, open01) {",
    "    /** Clear one embedding after its source search text changes. */\n    clearEmbedding(name) {\n        this._db.run('UPDATE tools SET embedding = NULL WHERE name = ?', [name]);\n        this._persist();\n    }\n    /** 只翻单工具门标志（三级开关最里层）：按工具名更新 tool_open 并落盘，不动同服务器其他工具。 */\n    setToolGateByName(name, open01) {",
  ],
]);

patchFile('dist/lib/registry.js', [
  [
    "    load() {\n        this._cache.clear();\n        const rows = this._store.loadAll();\n        for (const row of rows) {\n            this._cache.set(row.name, this._rowToEntry(row));\n        }\n    }",
    "    load() {\n        this._cache.clear();\n        const rows = this._store.loadAll();\n        for (const row of rows) {\n            const entry = this._rowToEntry(row);\n            const rebuiltSearchText = (0, schema_1.buildSearchText)(entry);\n            const searchTextChanged = entry.searchText !== rebuiltSearchText;\n            const usageCount = entry.usageCount || 0;\n            const successRateChanged = usageCount === 0 && entry.successRate !== 0;\n            entry.searchText = rebuiltSearchText;\n            if (searchTextChanged) entry.embedding = null;\n            this._cache.set(row.name, entry);\n            // Persist the schema-text migration without deleting any tool rows.\n            if (searchTextChanged || successRateChanged) {\n                if (successRateChanged) entry.successRate = 0;\n                this._store.upsert(entry);\n                if (searchTextChanged && this._store.clearEmbedding) this._store.clearEmbedding(entry.name);\n            }\n        }\n    }",
  ],
  [
    "            successRate: row.success_rate ?? 1.0,",
    "            successRate: (row.usage_count || 0) > 0 ? (row.success_rate ?? 0) : 0,",
  ],
]);

patchFile('dist/lib/router.js', [
  [
    " *   final = (trigger×3.0 + bm25_keyword×1.0 + semantic×2.0\n *         + log2(usageCount+1)×0.5 + successRate×1.0) × sourceWeight",
    " *   final = (trigger×3.0 + bm25_keyword×1.0 + semantic×2.0\n *         + log2(usageCount+1)×0.25 + observedSuccessRate×0.5) × sourceWeight\n * Semantic is an absolute cosine mapping, never a per-query min-max stretch.",
  ],
  [
    "    /** Stage 3: Semantic vector search. Weight: 2.0（归一化后参与融合，避免中文查询全员并列） */",
    "    /** Stage 3: Semantic vector search. Weight: 2.0 (fixed absolute cosine mapping). */",
  ],
  [
    "            const raws = semanticResults.map(r => r.score);\n            const mn = Math.min(...raws), mx = Math.max(...raws);\n            const span = mx - mn;\n            for (const r of semanticResults) {\n                const norm = span > 1e-9 ? (r.score - mn) / span : 0.5;\n                this._getOrCreate(scores, r.name).stage3 = norm * 2.0;\n            }",
    "            // Cosine scores are comparable across queries. A fixed floor removes\n            // weak semantic noise; per-query min-max would make the top result 2.0\n            // even for unrelated queries.\n            const semanticFloor = 0.2;\n            for (const r of semanticResults) {\n                const cosine = Number(r.score);\n                const norm = Number.isFinite(cosine)\n                    ? Math.max(0, Math.min(1, (cosine - semanticFloor) / (1 - semanticFloor)))\n                    : 0;\n                if (norm > 0) this._getOrCreate(scores, r.name).stage3 = norm * 2.0;\n            }",
  ],
  [
    "            const usageBonus = Math.log2((tool.usageCount || 0) + 1) * 0.5 * recencyFactor;\n            const successBonus = (tool.successRate ?? 1.0) * 1.0;",
    "            const usageBonus = Math.log2((tool.usageCount || 0) + 1) * 0.25 * recencyFactor;\n            // No calls means no success prior. Only observed calls contribute.\n            const successBonus = (tool.usageCount || 0) > 0\n                ? Math.max(0, Math.min(1, tool.successRate ?? 0)) * 0.5 : 0;",
  ],
]);

patchFile('dist/lib/mcp-discovery.js', [
  [
    "    /** Active MCP client connections (for live proxy execution) */\n    _clients;",
    "    /** Active MCP client connections (for live proxy execution) */\n    _clients;\n    /** Exact discovered target -> server/tool route; never parse by delimiter. */\n    _targetMap;",
  ],
  [
    "        this._clients = new Map();\n        this._managed = new Map();",
    "        this._clients = new Map();\n        this._targetMap = new Map();\n        this._managed = new Map();",
  ],
  [
    "    getClient(serverName) {\n        return this._clients.get(serverName) || null;\n    }",
    "    getClient(serverName) {\n        return this._clients.get(serverName) || null;\n    }\n    /** Resolve an exact discovered target without splitting server names. */\n    resolveTarget(target) {\n        return this._targetMap.get(target) || null;\n    }\n    /** Call an exact discovered target with the same timeout as discovery. */\n    async callToolTarget(target, args) {\n        const route = this.resolveTarget(target);\n        if (!route) throw new Error('Unknown MCP tool target: ' + target);\n        const client = this.getClient(route.serverName);\n        if (!client) throw new Error('MCP server not connected: ' + route.serverName);\n        return await this._withTimeout(client.callTool({ name: route.mcpTool, arguments: args || {} }), 'Tool call timeout (' + this._timeout + 'ms)');\n    }",
  ],
  [
    "        this._clients.clear();\n    }",
    "        this._clients.clear();\n        this._targetMap.clear();\n    }",
  ],
  [
    "        const client = this._clients.get(serverName);\n        if (!client)\n            return false;",
    "        const client = this._clients.get(serverName);\n        if (!client)\n            return false;",
  ],
  [
    "        this._clients.delete(serverName);\n        // Purge tools from this server",
    "        this._clients.delete(serverName);\n        for (const [target, route] of this._targetMap) {\n            if (route.serverName === serverName) this._targetMap.delete(target);\n        }\n        // Purge tools from this server",
  ],
  [
    "    /** @internal Connect to a single MCP server and list its tools. */\n    async _discoverServer(config) {\n        const t0 = Date.now();\n        const result = {\n            server: config.name, status: 'failed', toolCount: 0, tools: [], elapsed: 0,\n        };\n        let transport = null;\n        let timeoutId = null;\n        try {\n            const { client, transport: t, timer } = await this._connectServer(config);\n            transport = t;\n            timeoutId = timer;\n            const toolsResult = await client.listTools();\n            const tools = toolsResult.tools || [];\n            if (tools.length === 0) {\n                result.status = 'success';\n                result.elapsed = Date.now() - t0;\n                await client.close();\n                return result;\n            }\n            result.toolCount = this._indexTools(config.name, tools);\n            this._clients.set(config.name, client);\n            result.status = 'success';\n            result.tools = tools.map(t => t.name);\n            result.elapsed = Date.now() - t0;\n            console.error(`[QLN] Discovery: ${config.name} → ${result.toolCount} tools (${result.elapsed}ms)`);\n        }\n        catch (err) {\n            if (timeoutId)\n                clearTimeout(timeoutId);\n            try {\n                if (transport)\n                    await transport.close();\n            }\n            catch { /* ignore */ }\n            const msg = err instanceof Error ? err.message : String(err);\n            result.status = msg.includes('timeout') ? 'timeout' : 'failed';\n            result.error = msg;\n            result.elapsed = Date.now() - t0;\n            console.error(`[QLN] Discovery: ${config.name} failed — ${msg}`);\n        }\n        return result;\n    }\n    /** @internal Create transport + client, connect with timeout. 支持 stdio 与 HTTP。 */\n    async _connectServer(config) {",
    "    /** @internal Promise timeout used for connect, listTools, and callTool. */\n    async _withTimeout(promise, message) {\n        let timer;\n        try {\n            return await Promise.race([promise, new Promise((_, reject) => {\n                timer = setTimeout(() => reject(new Error(message)), this._timeout);\n            })]);\n        } finally {\n            if (timer) clearTimeout(timer);\n        }\n    }\n    /** @internal Connect to a single MCP server and list its tools. */\n    async _discoverServer(config) {\n        const t0 = Date.now();\n        const result = {\n            server: config.name, status: 'failed', toolCount: 0, tools: [], elapsed: 0,\n        };\n        let transport = null;\n        let client = null;\n        try {\n            ({ client, transport } = await this._connectServer(config));\n            const toolsResult = await this._withTimeout(client.listTools(), `Tool listing timeout (${this._timeout}ms)`);\n            const tools = toolsResult.tools || [];\n            if (tools.length === 0) {\n                result.status = 'success';\n                result.elapsed = Date.now() - t0;\n                await client.close();\n                return result;\n            }\n            result.toolCount = this._indexTools(config.name, tools);\n            this._clients.set(config.name, client);\n            client = null;\n            result.status = 'success';\n            result.tools = tools.map(t => t.name);\n            result.elapsed = Date.now() - t0;\n            console.error(`[QLN] Discovery: ${config.name} → ${result.toolCount} tools (${result.elapsed}ms)`);\n        }\n        catch (err) {\n            try { if (client) await client.close(); } catch { /* ignore */ }\n            try { if (transport) await transport.close(); } catch { /* ignore */ }\n            const msg = err instanceof Error ? err.message : String(err);\n            result.status = msg.toLowerCase().includes('timeout') ? 'timeout' : 'failed';\n            result.error = msg;\n            result.elapsed = Date.now() - t0;\n            console.error(`[QLN] Discovery: ${config.name} failed — ${msg}`);\n        }\n        return result;\n    }\n    /** @internal Create transport + client, connect with timeout. 支持 stdio 与 HTTP。 */\n    async _connectServer(config) {",
  ],
  [
    "        let timeoutId = null;\n        const connectPromise = client.connect(transport);\n        const timeoutPromise = new Promise((_, reject) => {\n            timeoutId = setTimeout(() => reject(new Error(`Connection timeout (${this._timeout}ms)`)), this._timeout);\n        });\n        await Promise.race([connectPromise, timeoutPromise]);\n        if (timeoutId)\n            clearTimeout(timeoutId);\n        return { client, transport, timer: timeoutId };",
    "        try {\n            await this._withTimeout(client.connect(transport), `Connection timeout (${this._timeout}ms)`);\n            return { client, transport };\n        } catch (err) {\n            try { await client.close(); } catch { /* ignore */ }\n            try { await transport.close(); } catch { /* ignore */ }\n            throw err;\n        }",
  ],
  [
    "        const existing = new Set(this._registry.getAll().filter(t => t.source === `mcp:${serverName}`).map(t => t.name));\n        const incomingNames = new Set(tools.map(tool => `mcp__${serverName}__${tool.name}`));",
    "        const existing = new Set(this._registry.getAll().filter(t => t.source === `mcp:${serverName}`).map(t => t.name));\n        for (const [target, route] of this._targetMap) {\n            if (route.serverName === serverName) this._targetMap.delete(target);\n        }\n        const incomingNames = new Set(tools.map(tool => `mcp__${serverName}__${tool.name}`));",
  ],
  [
    "        const rawTools = tools.map(tool => ({\n            name: `mcp__${serverName}__${tool.name}`,",
    "        const rawTools = tools.map(tool => ({\n            name: `mcp__${serverName}__${tool.name}`,",
  ],
  [
    "            boostKeywords: this._generateBoostKeywords(tool.name, tool.description || ''),\n        }));\n        return this._registry.registerBatch(rawTools);",
    "            boostKeywords: this._generateBoostKeywords(tool.name, tool.description || ''),\n        }));\n        for (const tool of tools) {\n            this._targetMap.set(`mcp__${serverName}__${tool.name}`, { serverName, mcpTool: tool.name });\n        }\n        return this._registry.registerBatch(rawTools);",
  ],
]);

patchFile('dist/tools/qln-helpers.js', [
  [
    "exports.formatAutoLowConfidence = formatAutoLowConfidence;",
    "exports.formatAutoLowConfidence = formatAutoLowConfidence;\nexports.formatSearchResults = formatSearchResults;",
  ],
  [
    "exports.CONFIDENCE_THRESHOLD = 2.0;",
    "exports.CONFIDENCE_THRESHOLD = 2.0;",
  ],
  [
    "/** Format low-confidence search-only result */\nfunction formatAutoLowConfidence(query, results, timing) {\n    const lines = results.map((r, i) => {\n        const schemaHint = r.inputSchema\n            ? ` | args: ${JSON.stringify(Object.keys(r.inputSchema?.['properties'] ?? r.inputSchema ?? {}))}`\n            : '';\n        return `${i + 1}. **${r.name}** (${r.score}) [${r.source}/${r.category}]${schemaHint}\\n   ${r.description || '(no description)'}`;\n    });\n    return text(`[auto] Low confidence — returning search results instead (top: ${results[0]?.score}, threshold: ${exports.CONFIDENCE_THRESHOLD})\\n\\n` +\n        `Route \"${query}\" (${timing.total}ms):\\n\\n${lines.join('\\n\\n')}\\n\\n` +\n        `→ Execute manually: n2_qln_call(action: \"exec\", tool: \"${results[0]?.name}\", args: {})`);\n}",
    "/** Build a schema-valid example value for the invocation hint. */\nfunction _exampleValue(schema) {\n    if (!schema || typeof schema !== 'object') return null;\n    if (schema.default !== undefined) return schema.default;\n    if (Array.isArray(schema.enum) && schema.enum.length) return schema.enum[0];\n    if (schema.type === 'object') return _exampleArgs(schema);\n    if (schema.type === 'array') return [];\n    if (schema.type === 'number' || schema.type === 'integer') return 0;\n    if (schema.type === 'boolean') return false;\n    return '<string>';\n}\nfunction _exampleArgs(schema) {\n    const props = schema && typeof schema === 'object' && schema.properties && typeof schema.properties === 'object'\n        ? schema.properties : {};\n    const required = Array.isArray(schema?.required) ? schema.required : [];\n    const args = {};\n    for (const name of required) {\n        if (Object.prototype.hasOwnProperty.call(props, name)) args[name] = _exampleValue(props[name]);\n    }\n    return args;\n}\nfunction _searchMatch(r) {\n    const target = r.name || '';\n    const source = String(r.source || '');\n    const server = source.startsWith('mcp:') ? source.slice(4) : '';\n    const prefix = server ? `mcp__${server}__` : '';\n    const name = prefix && target.startsWith(prefix) ? target.slice(prefix.length) : target;\n    const inputSchema = r.inputSchema && typeof r.inputSchema === 'object' ? r.inputSchema : { type: 'object', properties: {} };\n    return {\n        target, server, name, description: r.description || '', score: r.score,\n        input_schema: inputSchema,\n        invocation: { tool: 'n2_qln_call', arguments: { action: 'exec', tool: target, args: _exampleArgs(inputSchema) } },\n        source, category: r.category || 'misc',\n    };\n}\n/** Return the stable structured search contract used by search and low-confidence auto. */\nfunction formatSearchResults(results, meta = {}) {\n    return text(JSON.stringify({ matches: results.map(_searchMatch), ...meta }, null, 2));\n}\n/** Format low-confidence search-only result */\nfunction formatAutoLowConfidence(query, results, timing) {\n    return formatSearchResults(results, {\n        auto: { executed: false, reason: 'low_confidence', query, top_score: results[0]?.score ?? null, threshold: exports.CONFIDENCE_THRESHOLD, timing },\n    });\n}",
  ],
]);

patchFile('dist/tools/qln-call.js', [
  [
    "    const k = Math.min(topK || 5, 20);",
    "    const requestedTopK = Number.isFinite(topK) ? Math.trunc(topK) : 5;\n    const k = Math.min(Math.max(requestedTopK, 1), 20);",
  ],
  [
    "        const k = Math.min(topK || 5, 20);",
    "        const requestedTopK = Number.isFinite(topK) ? Math.trunc(topK) : 5;\n        const k = Math.min(Math.max(requestedTopK, 1), 20);",
  ],
  [
    "        const lines = results.map((r, i) => {\n            const schemaHint = r.inputSchema\n                ? ` | args: ${JSON.stringify(Object.keys(r.inputSchema?.['properties'] ?? r.inputSchema ?? {}))}`\n                : '';\n            return `${i + 1}. **${r.name}** (${r.score}) [${r.source}/${r.category}]${schemaHint}\\n   ${r.description || '(no description)'}`;\n        });\n        const top = results[0];\n        const hint = `\\n→ Execute: n2_qln_call(action: \"exec\", tool: \"${top.name}\", args: {})`;\n        return (0, qln_helpers_1.text)(`Route \"${query}\" (${timing.total}ms, stages: T${timing.stage1}+K${timing.stage2}+S${timing.stage3}ms):\\n\\n` +\n            `${lines.join('\\n\\n')}${hint}`);",
    "        return (0, qln_helpers_1.formatSearchResults)(results, {\n            query, timing,\n            stages: `T${timing.stage1}+K${timing.stage2}+S${timing.stage3}ms`,\n        });",
  ],
  [
    "    if (toolName.startsWith('mcp__') && discovery) {\n        const parts = toolName.split('__');\n        const serverName = parts[1];\n        const mcpTool = parts.slice(2).join('__');\n        // 门：关了就不调，并明确告诉用户门没开（缓存还在，enable 即可恢复）\n        if (typeof discovery.isGateOpen === 'function' && !discovery.isGateOpen(serverName)) {\n            const e = new Error(`MCP 门未打开: \"${serverName}\" 已关门（工具缓存已保留不删除）。用 n2_qln_call(action:\"enable\", name:\"${serverName}\") 开门后重试。`);\n            e.__qlnConfigError = true;\n            throw e;\n        }\n        const client = discovery.getClient(serverName);\n        if (!client) {\n            const e = new Error(`MCP server \"${serverName}\" not connected. Re-run discover for: ${serverName}`);\n            e.__qlnConfigError = true;\n            throw e;\n        }\n        const res = await client.callTool({ name: mcpTool, arguments: args || {} });\n        const text = (res.content || []).map(c => (c.text || '')).join('\\n');\n        return { result: text, source: `mcp:${serverName}`, elapsed: 0, isError: !!res.isError };\n    }",
    "    if (toolName.startsWith('mcp__') && discovery) {\n        const route = typeof discovery.resolveTarget === 'function' ? discovery.resolveTarget(toolName) : null;\n        if (!route) {\n            const e = new Error(`Unknown MCP tool target: \"${toolName}\" (target is not in the discovered registry)`);\n            e.__qlnConfigError = true;\n            throw e;\n        }\n        const serverName = route.serverName;\n        if (typeof discovery.isGateOpen === 'function' && !discovery.isGateOpen(serverName)) {\n            const e = new Error(`MCP 门未打开: \"${serverName}\" 已关门（工具缓存已保留不删除）。用 n2_qln_call(action:\"enable\", name:\"${serverName}\") 开门后重试。`);\n            e.__qlnConfigError = true;\n            throw e;\n        }\n        const res = typeof discovery.callToolTarget === 'function'\n            ? await discovery.callToolTarget(toolName, args || {})\n            : await discovery.getClient(serverName).callTool({ name: route.mcpTool, arguments: args || {} });\n        const text = (res.content || []).map(c => (c.text || '')).join('\\n');\n        return { result: text, source: `mcp:${serverName}`, elapsed: 0, isError: !!res.isError };\n    }",
  ],
]);

console.log(`Applied guarded NQ contract patches (${backups.length} backup(s) created).`);
