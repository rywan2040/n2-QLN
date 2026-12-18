import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import type { Registry } from './registry';
import type { Router } from './router';
/** MCP server connection config */
export interface McpServerConfig {
    /** Unique name for this server */
    name: string;
    /** Command to launch the server (e.g., 'node', 'python') */
    command: string;
    /** Arguments for the command */
    args: string[];
    /** Environment variables */
    env?: Record<string, string>;
    /** Working directory */
    cwd?: string;
}
/** Discovery result for a single server */
export interface DiscoveryResult {
    server: string;
    status: 'success' | 'failed' | 'timeout';
    toolCount: number;
    tools: string[];
    error?: string;
    elapsed: number;
}
/** Full auto-discovery result */
export interface AutoDiscoveryResult {
    total: number;
    registered: number;
    servers: DiscoveryResult[];
    elapsed: number;
}
/**
 * MCP Auto-Discovery engine.
 *
 * Connects to external MCP servers, lists their tools,
 * and registers them in the QLN index for semantic routing.
 *
 * Usage:
 *   const discovery = new McpDiscovery(registry, router);
 *   const result = await discovery.discoverAll(serverConfigs);
 */
export declare class McpDiscovery {
    private _registry;
    private _router;
    private _timeout;
    /** Active MCP client connections (for live proxy execution) */
    private _clients;
    constructor(registry: Registry, router: Router, timeout?: number);
    /**
     * Discover tools from all configured MCP servers.
     * Connects to each server, lists tools, registers in QLN.
     */
    discoverAll(servers: McpServerConfig[]): Promise<AutoDiscoveryResult>;
    /**
     * Discover tools from a single MCP server.
     */
    discoverServer(config: McpServerConfig): Promise<DiscoveryResult>;
    /**
     * Get active client connection for live tool execution.
     */
    getClient(serverName: string): Client | null;
    /**
     * Disconnect all active clients.
     */
    disconnectAll(): Promise<void>;
    /**
     * Disconnect a single server.
     */
    disconnect(serverName: string): Promise<boolean>;
    /** @internal Connect to a single MCP server and list its tools. */
    private _discoverServer;
    /** @internal Create transport + client, connect with timeout. */
    private _connectServer;
    /** @internal Purge old entries + register discovered tools. */
    private _indexTools;
    /**
     * Generate boost keywords from tool name and description.
     * Extracts action verbs and key nouns for BM25 boosting.
     */
    private _generateBoostKeywords;
}
//# sourceMappingURL=mcp-discovery.d.ts.map