import type { ExecResult, ToolHandler, CircuitBreakerConfig, CircuitState } from '../types';
interface ExecutorConfig {
    httpEndpoint?: string | null;
    timeout?: number;
    circuitBreaker?: Partial<CircuitBreakerConfig>;
}
/**
 * Tool executor — HTTP proxy + local function calls + Circuit Breaker.
 *
 * Execution priority:
 *   1. Circuit breaker check (reject if open)
 *   2. Local registered handler (via addHandler)
 *   3. HTTP proxy (when endpoint configured)
 *
 * Circuit Breaker states:
 *   closed    → normal, requests pass through
 *   open      → tool disabled, fast-fail (after N consecutive failures)
 *   half-open → recovery attempt (after recovery timeout)
 */
export declare class Executor {
    private _httpEndpoint;
    private _timeout;
    private _handlers;
    private _circuits;
    private _cbConfig;
    constructor(config?: ExecutorConfig);
    /** Register a local tool handler. */
    addHandler(name: string, handler: ToolHandler): void;
    /** Execute a tool (with circuit breaker protection). */
    exec(name: string, args?: Record<string, unknown>): Promise<ExecResult>;
    /** @internal Route to handler or HTTP proxy. */
    private _dispatch;
    /** @internal Circuit breaker gate — throws if tool is disabled. */
    private _checkCircuit;
    /** Get circuit breaker state for a tool. */
    getCircuitState(name: string): {
        state: CircuitState;
        failures: number;
    };
    /** Manually reset circuit breaker for a tool. */
    resetCircuit(name: string): void;
    /** Get all tripped circuits (for stats). */
    getTrippedCircuits(): Array<{
        name: string;
        failures: number;
        state: CircuitState;
    }>;
    /** Dynamically set HTTP endpoint. */
    setHttpEndpoint(endpoint: string): void;
    private _getCircuit;
    private _recordSuccess;
    private _recordFailure;
    /** @internal HTTP POST /call → tool execution */
    private _execHttp;
}
export {};
//# sourceMappingURL=executor.d.ts.map