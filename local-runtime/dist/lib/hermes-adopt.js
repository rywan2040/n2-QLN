"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.loadManagedServers = loadManagedServers;
exports.resolveHermesConfigPath = resolveHermesConfigPath;
exports.parseHermesMcpServers = parseHermesMcpServers;
exports.loadServersState = loadServersState;
exports.saveServersState = saveServersState;
// QLN — 服务器托管清单：自动识别 Hermes 的 mcp_servers + 本地 servers.local.js
// 状态落盘 data/servers-state.json（开关），供控制台 enable/disable 使用。
const fs_1 = require("fs");
const path_1 = require("path");
/** 定位 Hermes config.yaml：env HERMES_CONFIG > env HERMES_HOME/config.yaml > profile 探测。 */
function resolveHermesConfigPath() {
    if (process.env.HERMES_CONFIG) return process.env.HERMES_CONFIG;
    if (process.env.HERMES_HOME) {
        const p = path_1.join(process.env.HERMES_HOME, "config.yaml");
        if (fs_1.existsSync(p)) return p;
    }
    // Fallback discovery only: never hardcode a machine's profile path in published
    // code. HERMES_HOME / HERMES_PROFILES_DIR cover the normal cases; this sweep
    // finds a config.yaml under the usual per-user Hermes roots.
    const os_1 = require("os");
    const home = os_1.homedir();
    const roots = [
        process.env.HERMES_PROFILES_DIR,
        process.env.HERMES_HOME,
        path_1.join(home, "AppData", "Local", "hermes"),
        path_1.join(home, ".hermes"),
        path_1.join(home, ".local", "share", "hermes"),
    ].filter(Boolean);
    const candidates = [];
    for (const root of roots) {
        candidates.push(path_1.join(root, "config.yaml"));
        const profilesDir = path_1.join(root, "profiles");
        try {
            for (const entry of fs_1.readdirSync(profilesDir, { withFileTypes: true })) {
                if (entry.isDirectory()) candidates.push(path_1.join(profilesDir, entry.name, "config.yaml"));
            }
        }
        catch { }
    }
    for (const c of candidates) if (fs_1.existsSync(c)) return c;
    return null;
}
function _expandEnvRefs(s, envMap) {
    if (typeof s !== "string") return s;
    return s.replace(/\$\{([^}]+)\}/g, (_m, name) => {
        const key = String(name || "").trim();
        if (envMap && Object.prototype.hasOwnProperty.call(envMap, key)) return String(envMap[key]);
        if (process.env[key] !== undefined) return String(process.env[key]);
        return "";
    });
}
function _loadProfileEnv(configPath) {
    const envMap = {};
    try {
        const envPath = path_1.join(path_1.dirname(configPath), ".env");
        if (!fs_1.existsSync(envPath)) return envMap;
        for (const line of fs_1.readFileSync(envPath, "utf-8").split(/\r?\n/)) {
            const t = line.trim();
            if (!t || t.startsWith("#")) continue;
            const eq = t.indexOf("=");
            if (eq <= 0) continue;
            envMap[t.slice(0, eq).trim()] = t.slice(eq + 1).trim();
        }
    } catch { /* ignore */ }
    return envMap;
}
/**
 * 极简 YAML 解析：只抽 mcp_servers 段（无第三方依赖）。
 * 支持 stdio（command/args/env/enabled）与 HTTP（url/headers/enabled）。
 */
function parseHermesMcpServers(configPath) {
    const out = [];
    if (!configPath || !fs_1.existsSync(configPath)) return out;
    const text = fs_1.readFileSync(configPath, "utf-8");
    const lines = text.split(/\r?\n/);
    const envMap = _loadProfileEnv(configPath);
    let inMcp = false;
    let current = null;
    let currentKey = null;
    let inArgs = false;
    let inEnv = false;
    let inHeaders = false;
    const flush = () => { if (current && currentKey) out.push({ name: currentKey, cfg: current }); current = null; currentKey = null; inArgs = inEnv = inHeaders = false; };
    for (let i = 0; i < lines.length; i++) {
        const raw = lines[i];
        if (!raw.trim() || raw.trim().startsWith("#")) continue;
        const indent = raw.length - raw.trimStart().length;
        const line = raw.trim();
        if (indent === 0) {
            if (line.startsWith("mcp_servers:")) { inMcp = true; continue; }
            if (inMcp) { flush(); inMcp = false; }
            continue;
        }
        if (!inMcp) continue;
        if (indent === 2 && line.endsWith(":") && !line.includes(": ")) {
            flush();
            currentKey = line.slice(0, -1).trim().replace(/^["']|["']$/g, "");
            current = {};
            inArgs = inEnv = inHeaders = false;
            continue;
        }
        if (!current) continue;
        if (indent === 4) {
            inArgs = inEnv = inHeaders = false;
            if (line.startsWith("args:")) { current.args = []; inArgs = true; continue; }
            if (line === "env:") { current.env = {}; inEnv = true; continue; }
            if (line === "headers:") { current.headers = {}; inHeaders = true; continue; }
            const m = line.match(/^([A-Za-z0-9_]+):\s*(.*)$/);
            if (m) {
                const k = m[1];
                let v = (m[2] || "").trim().replace(/^["']|["']$/g, "");
                if (k === "enabled") current.enabled = !(v === "false" || v === "False" || v === "0");
                else if (k === "command" || k === "url") current[k] = _expandEnvRefs(v, envMap);
                else current[k] = v;
            }
            continue;
        }
        if (indent >= 6 && inArgs && line.startsWith("-")) {
            let v = line.slice(1).trim().replace(/^["']|["']$/g, "");
            current.args.push(_expandEnvRefs(v, envMap));
            continue;
        }
        if (indent >= 6 && (inEnv || inHeaders)) {
            const m = line.match(/^([^:]+):\s*(.*)$/);
            if (m) {
                const k = m[1].trim().replace(/^["']|["']$/g, "");
                let v = (m[2] || "").trim().replace(/^["']|["']$/g, "");
                if (inEnv) current.env[k] = _expandEnvRefs(v, envMap);
                else current.headers[k] = _expandEnvRefs(v, envMap);
            }
            continue;
        }
    }
    flush();
    return out;
}
function loadServersState(statePath) {
    try {
        if (fs_1.existsSync(statePath)) {
            const j = JSON.parse(fs_1.readFileSync(statePath, "utf-8"));
            if (j && typeof j === "object") return j;
        }
    } catch { /* ignore */ }
    return {};
}
function saveServersState(statePath, state) {
    try {
        fs_1.mkdirSync(path_1.dirname(statePath), { recursive: true });
        fs_1.writeFileSync(statePath, JSON.stringify(state, null, 2), "utf-8");
    } catch { /* ignore */ }
}
/** 本地 .env 路径：NQ 根目录（本文件在 dist/lib 下，上两级即 n2-qln 根；不写死绝对路径）。 */
function _localEnvPath() {
    return path_1.join(__dirname, "..", "..", ".env");
}
/**
 * 读 NQ 根目录 .env，只填充进程环境里缺失的键（Hermes 填表 mcp_servers.n2-qln.env 已设的值优先，不覆盖）。
 * 模块加载时执行一次；.env 缺失/解析失败静默跳过。行格式 KEY=VALUE，# 注释，值可带引号。
 */
function _loadDotEnv() {
    try {
        const p = _localEnvPath();
        if (!fs_1.existsSync(p)) return;
        for (const line of fs_1.readFileSync(p, "utf-8").split(/\r?\n/)) {
            const t = line.trim();
            if (!t || t.startsWith("#")) continue;
            const eq = t.indexOf("=");
            if (eq <= 0) continue;
            const k = t.slice(0, eq).trim();
            if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(k)) continue;
            if (process.env[k] !== undefined) continue; // 不覆盖已注入的值
            let v = t.slice(eq + 1).trim();
            if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
            process.env[k] = v;
        }
    } catch { /* ignore: .env 是可选配置 */ }
}
_loadDotEnv();
/** env QLN_ADOPT_EXCLUDE（.env 或 Hermes 填表注入；逗号/分号/空格分隔）→ 去空名字数组；未设返回 []。只做增量，内置 n2-qln 始终在排除集内。 */
function _parseExcludeEnv(raw) {
    if (typeof raw !== "string" || !raw.trim()) return [];
    return raw.split(/[\s,;]+/).map((s) => s.trim()).filter(Boolean);
}
/**
 * 合并托管清单：Hermes mcp_servers（自动识别）+ servers.local.js（手动补充，后者优先）。
 * 跳过 n2-qln 自身。effective enabled = 控制台状态文件优先，其次 Hermes 配置里的 enabled。
 * opts.includeDisabled=true 时连关着的条目一起返回（带 enabled 标记），供控制台重新打开；
 * 默认只返回 effective enabled 的条目。
 * 返回 [{name, command?, args?, env?, url?, headers?, origin, enabled}]。
 */
function loadManagedServers(opts) {
    const o = opts || {};
    const includeDisabled = !!o.includeDisabled;
    const dataDir = o.dataDir || path_1.join(__dirname, "..", "..", "data");
    const statePath = path_1.join(dataDir, "servers-state.json");
    const state = loadServersState(statePath);
    const hermesPath = o.hermesConfigPath || resolveHermesConfigPath();
    const stateEnabled = (name, fallback) => {
        if (state[name] && typeof state[name].enabled === "boolean") return state[name].enabled;
        return fallback;
    };
    const merged = new Map();
    // 排除清单：不认领进 NQ 托管面的 Hermes 条目。内置只有 n2-qln（自引用永防）；
    // 其余排除名走 NQ 根目录 .env 的 QLN_ADOPT_EXCLUDE（见文件头 _loadDotEnv），逗号/分号/空格分隔——
    // 当前 .env 里是 skill-router（用户定稿：独立走 Hermes，不经 NQ 门控）。新增排除名只改 .env。
    const ADOPT_EXCLUDE = new Set(["n2-qln", ..._parseExcludeEnv(process.env.QLN_ADOPT_EXCLUDE)]);
    for (const e of parseHermesMcpServers(hermesPath)) {
        const name = e.name;
        if (!name || ADOPT_EXCLUDE.has(name)) continue;
        const cfg = e.cfg || {};
        const enabled = stateEnabled(name, cfg.enabled !== false);
        if (!enabled && !includeDisabled) continue;
        const entry = { name, origin: "hermes", enabled };
        if (cfg.command) { entry.command = cfg.command; entry.args = cfg.args || []; entry.env = cfg.env || {}; }
        else if (cfg.url) { entry.url = cfg.url; entry.headers = cfg.headers || {}; }
        else continue;
        merged.set(name, entry);
    }
    // servers.local.js 手动补充（后者优先）
    try {
        const localPath = path_1.join(__dirname, "..", "..", "servers.local.js");
        if (fs_1.existsSync(localPath)) {
            const local = require(localPath);
            if (Array.isArray(local)) {
                for (const s of local) {
                    if (!s || !s.name) continue;
                    if (s.name === "n2-qln") continue;
                    const enabled = stateEnabled(s.name, s.enabled !== false);
                    if (!enabled && !includeDisabled) continue;
                    merged.set(s.name, { ...s, origin: "local", enabled });
                }
            }
        }
    } catch { /* ignore */ }
    return [...merged.values()];
}
//# sourceMappingURL=hermes-adopt.js.map
