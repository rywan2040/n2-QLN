"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.defaults = void 0;
exports.loadConfig = loadConfig;
// QLN — Config loader (default + local deep merge)
const path_1 = __importDefault(require("path"));
const fs_1 = __importDefault(require("fs"));
/** Default configuration */
const defaults = {
    dataDir: path_1.default.join(__dirname, '..', '..', 'data'),
    embedding: {
        enabled: true,
        model: 'nomic-embed-text',
        endpoint: 'http://127.0.0.1:11434',
        apiKey: '',
        mode: '',
    },
    executor: {
        httpEndpoint: null,
        timeout: 20000,
    },
    providers: {
        enabled: true,
        dir: path_1.default.join(__dirname, '..', '..', 'providers'),
    },
    // 入库翻译（Aikun）：启动自动读 /v1/models 挑模型；apiKey 走环境变量 AIKUN_API_KEY 或 ReadMe 的 key
    translate: {
        enabled: true,
        base: 'http://127.0.0.1:3000',
        apiKey: '',
        model: null,
        timeoutMs: 20000,
    },
    search: {
        defaultTopK: 5,
        threshold: 0.1,
        sourceWeights: { mcp: 1.2, plugin: 1.0, local: 0.8 },
    },
};
exports.defaults = defaults;
/**
 * Load config — apply config.local.js overrides on top of defaults.
 */
function loadConfig() {
    const config = JSON.parse(JSON.stringify(defaults));
    const localPath = path_1.default.join(__dirname, '..', '..', 'config.local.js');
    if (fs_1.default.existsSync(localPath)) {
        try {
            // config.local.js is a CJS module — require is intentional
            const local = require(localPath);
            deepMerge(config, local);
        }
        catch (e) {
            const msg = e instanceof Error ? e.message : String(e);
            console.warn(`[QLN] config.local.js load failed: ${msg}`);
        }
    }
    return config;
}
/**
 * Deep merge (merge source into target).
 */
function deepMerge(target, source) {
    for (const key of Object.keys(source)) {
        if (source[key] && typeof source[key] === 'object' && !Array.isArray(source[key])
            && target[key] && typeof target[key] === 'object') {
            deepMerge(target[key], source[key]);
        }
        else {
            target[key] = source[key];
        }
    }
}
//# sourceMappingURL=config.js.map