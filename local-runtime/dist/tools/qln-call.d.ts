import type { Router } from '../lib/router';
import type { Executor } from '../lib/executor';
import type { Registry } from '../lib/registry';
import type { McpDiscovery } from '../lib/mcp-discovery';
/** Zod-like validator interface (minimal) */
interface ZodLike {
    enum(values: readonly string[]): {
        describe(d: string): unknown;
    };
    string(): {
        optional(): {
            describe(d: string): unknown;
        };
    };
    number(): {
        optional(): {
            describe(d: string): unknown;
        };
    };
    record(v: unknown): {
        optional(): {
            describe(d: string): unknown;
        };
    };
    array(v: unknown): {
        optional(): {
            describe(d: string): unknown;
        };
    };
    unknown(): unknown;
}
/** MCP server interface (minimal — uses any to match SDK's complex overloads) */
interface McpServerLike {
    tool(...args: unknown[]): unknown;
}
/**
 * Register the unified n2_qln_call MCP tool.
 */
export declare function registerQlnCall(server: McpServerLike, z: ZodLike, router: Router, executor: Executor, registry: Registry, discovery?: McpDiscovery | null): void;
export {};
//# sourceMappingURL=qln-call.d.ts.map