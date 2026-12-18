"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.loadProviders = loadProviders;
exports.watchProviders = watchProviders;
// QLN — Provider manifest loader (providers/*.json → registry auto-registration)
// Includes hot reload via fs.watch for development
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
const schema_1 = require("./schema");
/** Required fields for a valid provider manifest. */
const REQUIRED_MANIFEST_FIELDS = ['provider', 'tools'];
/**
 * Load all provider manifests from a directory and register their tools.
 */
function loadProviders(providersDir, registry) {
    const result = { loaded: 0, skipped: 0, failed: 0, details: [] };
    if (!fs_1.default.existsSync(providersDir))
        return result;
    const files = fs_1.default.readdirSync(providersDir)
        .filter((f) => f.endsWith('.json'));
    if (files.length === 0)
        return result;
    for (const file of files) {
        const filePath = path_1.default.join(providersDir, file);
        try {
            const manifest = _parseManifest(filePath);
            if (!manifest) {
                result.skipped++;
                result.details.push({ file, status: 'skipped', reason: 'invalid manifest' });
                continue;
            }
            const tools = _normalizeTools(manifest);
            if (tools.length === 0) {
                result.skipped++;
                result.details.push({ file, status: 'skipped', reason: 'no valid tools' });
                continue;
            }
            // Idempotent: purge old entries from this provider before re-registering
            registry.purgeBySource(`provider:${manifest.provider}`);
            const count = registry.registerBatch(tools);
            result.loaded += count;
            result.details.push({
                file,
                status: 'loaded',
                provider: manifest.provider,
                toolCount: count,
            });
        }
        catch (err) {
            result.failed++;
            const msg = err instanceof Error ? err.message : String(err);
            result.details.push({ file, status: 'failed', reason: msg });
        }
    }
    return result;
}
/**
 * Parse and validate a manifest JSON file.
 */
function _parseManifest(filePath) {
    const raw = fs_1.default.readFileSync(filePath, 'utf-8');
    const manifest = JSON.parse(raw);
    // Validate required fields
    for (const field of REQUIRED_MANIFEST_FIELDS) {
        if (!manifest[field])
            return null;
    }
    // tools must be a non-empty array
    if (!Array.isArray(manifest.tools))
        return null;
    return manifest;
}
/**
 * Normalize tool entries from a manifest for registry registration.
 * Injects provider metadata and assigns source = "provider:{name}".
 */
function _normalizeTools(manifest) {
    const providerName = manifest.provider;
    const tools = [];
    for (const raw of manifest.tools) {
        // Skip tools missing required fields
        if (!raw.name || !raw.description)
            continue;
        tools.push({
            name: raw.name,
            description: raw.description,
            source: `provider:${providerName}`,
            category: raw.category || (0, schema_1.inferCategory)(raw.name, 'provider'),
            provider: providerName,
            inputSchema: raw.inputSchema || null,
            triggers: raw.triggers || undefined,
            tags: raw.tags || [],
            examples: raw.examples || [],
            endpoint: raw.endpoint || '',
            boostKeywords: raw.boostKeywords || undefined,
        });
    }
    return tools;
}
/**
 * Watch providers directory for changes and auto-reload.
 * Debounces to avoid rapid-fire reloads.
 * @returns cleanup function to stop watching
 */
function watchProviders(providersDir, registry, onReload) {
    if (!fs_1.default.existsSync(providersDir)) {
        console.error(`[QLN] Hot Reload: providers dir not found: ${providersDir}`);
        return () => { };
    }
    let debounceTimer = null;
    const DEBOUNCE_MS = 500;
    const watcher = fs_1.default.watch(providersDir, (eventType, filename) => {
        // Only react to .json file changes
        if (!filename || !filename.endsWith('.json'))
            return;
        // Debounce: collapse rapid changes into one reload
        if (debounceTimer)
            clearTimeout(debounceTimer);
        debounceTimer = setTimeout(() => {
            console.error(`[QLN] Hot Reload: ${eventType} ${filename} → reloading providers...`);
            try {
                const result = loadProviders(providersDir, registry);
                console.error(`[QLN] Hot Reload: ${result.loaded} tools reloaded`);
                if (onReload)
                    onReload(result);
            }
            catch (err) {
                const msg = err instanceof Error ? err.message : String(err);
                console.error(`[QLN] Hot Reload error: ${msg}`);
            }
        }, DEBOUNCE_MS);
    });
    console.error(`[QLN] Hot Reload: watching ${providersDir}`);
    return () => {
        if (debounceTimer)
            clearTimeout(debounceTimer);
        watcher.close();
        console.error('[QLN] Hot Reload: stopped');
    };
}
//# sourceMappingURL=provider-loader.js.map