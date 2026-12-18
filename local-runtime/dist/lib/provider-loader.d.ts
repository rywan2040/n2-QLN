import type { Registry } from './registry';
import type { ProviderLoadResult } from '../types';
/**
 * Load all provider manifests from a directory and register their tools.
 */
export declare function loadProviders(providersDir: string, registry: Registry): ProviderLoadResult;
/**
 * Watch providers directory for changes and auto-reload.
 * Debounces to avoid rapid-fire reloads.
 * @returns cleanup function to stop watching
 */
export declare function watchProviders(providersDir: string, registry: Registry, onReload?: (result: ProviderLoadResult) => void): () => void;
//# sourceMappingURL=provider-loader.d.ts.map