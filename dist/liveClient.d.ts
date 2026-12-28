import { McpToolDefinition } from './types.js';
/**
 * Spawn a local MCP server over stdio, connect to it, and retrieve its live
 * tool definitions. The transport is always closed before returning, even when
 * the server fails to start or errors during the handshake. `env` is added to
 * the small default environment (PATH, HOME, ...); nothing else is inherited.
 * The server's stderr is relayed line by line after `[name]`, with control characters
 * escaped and secret `env` values and credential arguments masked.
 */
export declare function fetchToolsFromStdioServer(command: string, args?: string[], timeoutMs?: number, env?: Record<string, string>, name?: string): Promise<McpToolDefinition[]>;
/**
 * Connect to a remote MCP server over the legacy HTTP+SSE transport only,
 * retrieve its live tool definitions, and cleanly close the connection.
 */
export declare function fetchToolsFromSseServer(url: string | URL, headers?: Record<string, string>, timeoutMs?: number): Promise<McpToolDefinition[]>;
/**
 * Connect to a remote MCP server over Streamable HTTP, retrieve its live tool
 * definitions, and end the session.
 */
export declare function fetchToolsFromStreamableHttpServer(url: string | URL, headers?: Record<string, string>, timeoutMs?: number): Promise<McpToolDefinition[]>;
/**
 * Fetch tool definitions from a remote MCP server. Tries Streamable HTTP first
 * and falls back to legacy HTTP+SSE when the endpoint rejects it. `timeoutMs`
 * covers both attempts.
 */
export declare function fetchToolsFromRemoteServer(url: string | URL, headers?: Record<string, string>, timeoutMs?: number): Promise<McpToolDefinition[]>;
