"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.Embedding = void 0;
// QLN — Embedding engine（双模式）
//  - openai：直连 OpenAI 兼容 /v1/embeddings（默认走 Aikun 网关 :3000/v1）；
//    模型/链接/密钥全从 Hermes 填表 env：QLN_EMBED_MODEL / QLN_EMBED_ENDPOINT / QLN_EMBED_API_KEY
//  - ollama：老形状 /api/embeddings + /api/embed（本地 Ollama 或旧 relay 兜底）
// Vector embedding generation for semantic search (Stage 3)
const http_1 = __importDefault(require("http"));
const https_1 = require("https");
/**
 * Embedding 引擎。优先级：env > 配置 > 默认。
 * mode 未指定时：endpoint 含 /v1 或带 apiKey → openai，否则 ollama。
 */
class Embedding {
    model;
    endpoint;
    dimensions;
    apiKey;
    mode;
    _available;
    _availableCheckedAt;
    constructor(config = {}) {
        this.model = process.env.QLN_EMBED_MODEL || config.model || 'nomic-embed-text';
        this.endpoint = (process.env.QLN_EMBED_ENDPOINT || config.endpoint || 'http://127.0.0.1:11434').replace(/\/+$/, '');
        this.apiKey = process.env.QLN_EMBED_API_KEY || process.env.AIKUN_API_KEY || config.apiKey || '';
        const wantMode = (process.env.QLN_EMBED_MODE || config.mode || '').toLowerCase();
        this.mode = wantMode || ((/\/v1(\/|$)/.test(this.endpoint) || this.apiKey) ? 'openai' : 'ollama');
        this.dimensions = null;
        this._available = null;
        this._availableCheckedAt = 0;
    }
    /** Check Ollama availability (TTL cached — re-checks every 5 minutes). */
    async isAvailable() {
        const TTL_MS = 5 * 60 * 1000;
        if (this._available !== null && (Date.now() - this._availableCheckedAt) < TTL_MS) {
            return this._available;
        }
        try {
            const vec = await this.embed('test');
            this._available = vec.length > 0;
            this.dimensions = vec.length;
            this._availableCheckedAt = Date.now();
            return this._available;
        }
        catch {
            this._available = false;
            this._availableCheckedAt = Date.now();
            return false;
        }
    }
    /** Generate vector embedding from text. */
    async embed(text) {
        if (!text || text.trim().length === 0)
            return [];
        const input = text.length > 2000 ? text.slice(0, 2000) : text;
        if (this.mode === 'openai') {
            try {
                const result = await this._postOpenAI(input);
                const vec = (result.data && result.data[0] && result.data[0].embedding) || null;
                if (Array.isArray(vec)) {
                    this.dimensions = vec.length;
                    return vec;
                }
            } catch { /* fall through to ollama shapes */ }
            return [];
        }
        for (const apiPath of ['/api/embeddings', '/api/embed']) {
            try {
                const body = apiPath === '/api/embeddings'
                    ? { model: this.model, prompt: input }
                    : { model: this.model, input: input };
                const result = await this._post(apiPath, body);
                if (result.embedding && Array.isArray(result.embedding)) {
                    this.dimensions = result.embedding.length;
                    return result.embedding;
                }
                if (result.embeddings && Array.isArray(result.embeddings) && result.embeddings[0]) {
                    this.dimensions = result.embeddings[0].length;
                    return result.embeddings[0];
                }
            }
            catch {
                continue;
            }
        }
        return [];
    }
    /** Batch embedding generation. */
    async embedBatch(texts) {
        const results = [];
        for (const text of texts) {
            results.push(await this.embed(text));
        }
        return results;
    }
    /** Cosine similarity between two vectors. */
    cosineSimilarity(a, b) {
        if (!a || !b || a.length === 0 || a.length !== b.length)
            return 0;
        let dot = 0, normA = 0, normB = 0;
        for (let i = 0; i < a.length; i++) {
            dot += a[i] * b[i];
            normA += a[i] * a[i];
            normB += b[i] * b[i];
        }
        const denom = Math.sqrt(normA) * Math.sqrt(normB);
        return denom === 0 ? 0 : dot / denom;
    }
    /** @internal OpenAI 兼容 /v1/embeddings（Aikun 网关 / 硅基流动直连） */
    _postOpenAI(input) {
        return new Promise((resolve, reject) => {
            const url = new URL(this.endpoint.endsWith('/embeddings') ? this.endpoint : this.endpoint + '/embeddings');
            const lib = url.protocol === 'https:' ? https_1 : http_1.default;
            const payload = JSON.stringify({ model: this.model, input, encoding_format: 'float' });
            const headers = { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) };
            if (this.apiKey) headers['Authorization'] = 'Bearer ' + this.apiKey;
            const req = lib.request({
                hostname: url.hostname,
                port: url.port || (url.protocol === 'https:' ? 443 : 80),
                path: url.pathname + url.search,
                method: 'POST',
                headers,
                timeout: 30000,
            }, (res) => {
                let data = '';
                res.on('data', (chunk) => { data += chunk; });
                res.on('end', () => {
                    if (res.statusCode && res.statusCode >= 400) {
                        reject(new Error(`Embeddings ${res.statusCode}: ${data.slice(0, 200)}`));
                        return;
                    }
                    try { resolve(JSON.parse(data)); }
                    catch { reject(new Error(`Invalid JSON: ${data.slice(0, 100)}`)); }
                });
            });
            req.on('error', reject);
            req.on('timeout', () => { req.destroy(); reject(new Error('timeout')); });
            req.write(payload);
            req.end();
        });
    }
    /** @internal HTTP POST to Ollama API */
    _post(apiPath, body) {
        return new Promise((resolve, reject) => {
            const url = new URL(this.endpoint);
            const options = {
                hostname: url.hostname,
                port: url.port || 11434,
                path: apiPath,
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                timeout: 30000,
            };
            const req = http_1.default.request(options, (res) => {
                let data = '';
                res.on('data', (chunk) => { data += chunk; });
                res.on('end', () => {
                    if (res.statusCode && res.statusCode >= 400) {
                        reject(new Error(`Ollama ${res.statusCode}: ${data.slice(0, 200)}`));
                        return;
                    }
                    try {
                        resolve(JSON.parse(data));
                    }
                    catch {
                        reject(new Error(`Invalid JSON: ${data.slice(0, 100)}`));
                    }
                });
            });
            req.on('error', reject);
            req.on('timeout', () => { req.destroy(); reject(new Error('timeout')); });
            req.write(JSON.stringify(body));
            req.end();
        });
    }
}
exports.Embedding = Embedding;
//# sourceMappingURL=embedding.js.map