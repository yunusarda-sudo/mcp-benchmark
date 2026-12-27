import { McpServerConfigEntry, McpToolDefinition } from './types.js';
export interface LoadedServerResult {
    serverName: string;
    tools: McpToolDefinition[];
    error?: string;
}
/** The server entries of a client configuration file, without contacting any of them. */
export declare function readConfigServers(configPath: string): Record<string, McpServerConfigEntry>;
/**
 * Loads and audits all MCP servers defined in a client configuration file
 * (e.g., claude_desktop_config.json, mcp.json).
 */
export declare function loadToolsFromConfig(configPath: string): Promise<LoadedServerResult[]>;
