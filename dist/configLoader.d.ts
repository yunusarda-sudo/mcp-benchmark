import { McpToolDefinition } from './types.js';
export interface LoadedServerResult {
    serverName: string;
    tools: McpToolDefinition[];
    error?: string;
}
/**
 * Parses a client config as JSONC: `//` and block comments plus trailing
 * commas are allowed, as editors such as VS Code permit in mcp.json.
 * Comment and comma handling never touches string contents, so values like
 * "https://example.com" survive unchanged. Comments are blanked out rather
 * than removed, keeping line and column numbers in parse errors accurate.
 */
export declare function parseJsonc(content: string): unknown;
/**
 * Loads and audits all MCP servers defined in a client configuration file
 * (e.g., claude_desktop_config.json, mcp.json).
 */
export declare function loadToolsFromConfig(configPath: string): Promise<LoadedServerResult[]>;
