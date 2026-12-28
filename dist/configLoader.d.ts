import { McpServerConfigEntry, McpToolDefinition } from './types.js';
export interface LoadedServerResult {
    serverName: string;
    tools: McpToolDefinition[];
    error?: string;
}
/** The server entries of a client configuration file, without contacting any of them. */
export declare function readConfigServers(configPath: string): Record<string, McpServerConfigEntry>;
/** An error about a server, without the credentials its entry gave it. */
export declare function redactEntryError(message: string, entry: McpServerConfigEntry): string;
/**
 * Loads and audits all MCP servers defined in a client configuration file
 * (e.g., claude_desktop_config.json, mcp.json).
 */
export declare function loadToolsFromConfig(configPath: string): Promise<LoadedServerResult[]>;
