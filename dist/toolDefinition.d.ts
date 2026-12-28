import { McpToolDefinition } from './types.js';
export declare function isRecord(value: unknown): value is Record<string, unknown>;
/**
 * Checks what the analyzer needs from a tool read from a file or a live server.
 * Anything else is left for the rules to report. `index` is zero-based.
 */
export declare function assertToolDefinition(tool: unknown, index: number): asserts tool is McpToolDefinition;
