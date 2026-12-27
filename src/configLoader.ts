import fs from 'node:fs';
import path from 'node:path';
import { commandSecrets, headerSecrets, redactError } from './safeText.js';
import { McpConfigFile, McpServerConfigEntry, McpToolDefinition } from './types.js';

export interface LoadedServerResult {
  serverName: string;
  tools: McpToolDefinition[];
  error?: string;
}

/** The server entries of a client configuration file, without contacting any of them. */
export function readConfigServers(configPath: string): Record<string, McpServerConfigEntry> {
  const resolved = path.resolve(configPath);
  let parsed: McpConfigFile;

  try {
    const content = fs.readFileSync(resolved, 'utf8');
    parsed = JSON.parse(content);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Failed to read configuration file at ${resolved}: ${message}`);
  }

  const servers = parsed.mcpServers || parsed.servers;
  if (!servers || typeof servers !== 'object' || Array.isArray(servers)) {
    throw new Error(`Invalid MCP configuration at ${resolved}: expected "mcpServers" or "servers" object.`);
  }
  return servers;
}

/**
 * Loads and audits all MCP servers defined in a client configuration file
 * (e.g., claude_desktop_config.json, mcp.json).
 */
export async function loadToolsFromConfig(configPath: string): Promise<LoadedServerResult[]> {
  const servers = readConfigServers(configPath);

  const results: LoadedServerResult[] = [];

  for (const [serverName, entry] of Object.entries(servers)) {
    if (!entry || typeof entry !== 'object') {
      results.push({ serverName, tools: [], error: 'Invalid server configuration entry.' });
      continue;
    }

    try {
      if (entry.command) {
        const { fetchToolsFromStdioServer } = await import('./liveClient.js');
        const tools = await fetchToolsFromStdioServer(entry.command, entry.args ?? [], undefined, entry.env);
        results.push({ serverName, tools });
      } else if (entry.url) {
        const { fetchToolsFromRemoteServer, fetchToolsFromSseServer } = await import('./liveClient.js');
        const fetchTools = entry.type === 'sse' ? fetchToolsFromSseServer : fetchToolsFromRemoteServer;
        const tools = await fetchTools(entry.url, entry.headers);
        results.push({ serverName, tools });
      } else {
        results.push({ serverName, tools: [], error: 'Server entry must specify either "command" or "url".' });
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const safe = entry.command
        ? redactError(message, undefined, [
            ...Object.values(entry.env ?? {}),
            ...commandSecrets([entry.command, ...(entry.args ?? [])].map(String)),
          ])
        : redactError(message, entry.url, headerSecrets(entry.headers));
      results.push({ serverName, tools: [], error: safe });
    }
  }

  return results;
}
