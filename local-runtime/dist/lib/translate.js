"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.createTranslator = createTranslator;
exports.pickTranslateModel = pickTranslateModel;
// QLN — Aikun 翻译客户端（入库时翻译工具描述，查询时零调用）
// 自动读：启动时 GET {aikunBase}/v1/models，从清单里挑翻译模型。
// 挑中后灌进内存引用变量 config.translate.model；Aikun 没开则静默禁用，英文搜索照常。
const http_1 = require("http");
const https_1 = require("https");
function _requestJson(method, urlStr, body, apiKey, timeoutMs) {
    return new Promise((resolve, reject) => {
        let url;
        try { url = new URL(urlStr); } catch (e) { reject(e); return; }
        const lib = url.protocol === "https:" ? https_1 : http_1;
        const payload = body ? JSON.stringify(body) : null;
        const headers = {};
        if (payload) headers["Content-Type"] = "application/json";
        if (apiKey) headers["Authorization"] = "Bearer " + apiKey;
        const req = lib.request({
            hostname: url.hostname,
            port: url.port || (url.protocol === "https:" ? 443 : 80),
            path: url.pathname + url.search,
            method,
            headers,
            timeout: timeoutMs || 15000,
        }, (res) => {
            let data = "";
            res.on("data", (c) => { data += c; });
            res.on("end", () => {
                if (res.statusCode && res.statusCode >= 400) {
                    reject(new Error("HTTP " + res.statusCode + ": " + data.slice(0, 300)));
                    return;
                }
                try { resolve(data ? JSON.parse(data) : {}); }
                catch (e) { reject(new Error("Invalid JSON: " + data.slice(0, 150))); }
            });
        });
        req.on("error", reject);
        req.on("timeout", () => { req.destroy(); reject(new Error("timeout")); });
        if (payload) req.write(payload);
        req.end();
    });
}
/** 从 Aikun 模型清单里挑翻译模型。优先级：Hunyuan-MT > 含 mt/translate > GLM-4-9B > Qwen。 */
function pickTranslateModel(models) {
    if (!Array.isArray(models) || models.length === 0) return null;
    const ids = models.map((m) => (typeof m === "string" ? m : (m && m.id) || "")).filter(Boolean);
    const has = (pred) => ids.find(pred) || null;
    return (
        has((id) => /hunyuan-mt/i.test(id)) ||
        has((id) => /(^|[^a-z])mt(-|_|$)|translate|translator/i.test(id)) ||
        has((id) => /glm-4-9b/i.test(id)) ||
        has((id) => /qwen/i.test(id)) ||
        null
    );
}
/**
 * 创建翻译器。cfg: { enabled, base, apiKey, model(期望名), timeoutMs }
 * model 为 null 时先自动读清单再挑；挑不到则禁用（translate 原样返回）。
 */
function createTranslator(cfg) {
    const conf = cfg || {};
    const base = String(conf.base || process.env.AIKUN_BASE || "http://127.0.0.1:3000").replace(/\/+$/, "");
    const apiKey = conf.apiKey || process.env.AIKUN_API_KEY || "";
    const timeoutMs = conf.timeoutMs || 20000;
    // 模型名优先级：Hermes 填表 env（QLN_TRANSLATE_MODEL/AIKUN_MODEL）> 配置文件 > 自动读清单
    let resolvedModel = process.env.QLN_TRANSLATE_MODEL || process.env.AIKUN_MODEL || conf.model || null;
    let triedResolve = false;
    async function ensureModel() {
        if (resolvedModel) return resolvedModel;
        if (triedResolve) return null;
        triedResolve = true;
        try {
            const list = await _requestJson("GET", base + "/v1/models", null, apiKey, timeoutMs);
            const picked = pickTranslateModel(list && list.data);
            resolvedModel = picked;
            return picked;
        } catch {
            return null;
        }
    }
    return {
        base,
        get model() { return resolvedModel; },
        async isAvailable() {
            if (conf.enabled === false) return false;
            const m = await ensureModel();
            return !!m;
        },
        async translate(text) {
            if (!text || !String(text).trim()) return "";
            if (conf.enabled === false) return "";
            const model = await ensureModel();
            if (!model) return "";
            const prompt = "Translate the following English tool description into Chinese. " +
                "Keep tool names, parameter names (like owner, repo, title, head, base) and code identifiers unchanged. " +
                "Output ONLY the Chinese translation, no explanation.\n\n" + String(text).slice(0, 1200);
            const body = {
                model,
                messages: [{ role: "user", content: prompt }],
                temperature: 0,
                max_tokens: 500,
            };
            const resp = await _requestJson("POST", base + "/v1/chat/completions", body, apiKey, timeoutMs);
            const content = resp && resp.choices && resp.choices[0] && resp.choices[0].message && resp.choices[0].message.content;
            return typeof content === "string" ? content.trim() : "";
        },
        /** 启动时调用一次，把自动读的结果灌进引用变量，便于日志确认。 */
        async warmup() {
            const m = await ensureModel();
            if (m) console.error("[QLN] translate: auto-read Aikun model -> " + m + " via " + base);
            return m;
        },
    };
}
//# sourceMappingURL=translate.js.map
