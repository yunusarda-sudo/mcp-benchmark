import fs from 'node:fs';
import path from 'node:path';
import { commandSecrets, envSecrets, headerSecrets, redactError } from './safeText.js';
/** The server entries of a client configuration file, without contacting any of them. */
export function readConfigServers(configPath) {
    const resolved = path.resolve(configPath);
    let parsed;
    try {
        const content = fs.readFileSync(resolved, 'utf8');
        parsed = JSON.parse(content);
    }
    catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        throw new Error(`Failed to read configuration file at ${resolved}: ${message}`);
    }
    const servers = parsed.mcpServers || parsed.servers;
    if (!servers || typeof servers !== 'object' || Array.isArray(servers)) {
        throw new Error(`Invalid MCP configuration at ${resolved}: expected "mcpServers" or "servers" object.`);
    }
    return servers;
}
/** An error about a server, without the credentials its entry gave it. */
export function redactEntryError(message, entry) {
    if (!entry.command)
        return redactError(message, entry.url, headerSecrets(entry.headers));
    const words = [entry.command, ...(entry.args ?? [])].map(String);
    return redactError(message, undefined, [...envSecrets(entry.env), ...commandSecrets(words)]);
}
/**
 * Loads and audits all MCP servers defined in a client configuration file
 * (e.g., claude_desktop_config.json, mcp.json).
 */
export async function loadToolsFromConfig(configPath) {
    const servers = readConfigServers(configPath);
    const results = [];
    for (const [serverName, entry] of Object.entries(servers)) {
        if (!entry || typeof entry !== 'object') {
            results.push({ serverName, tools: [], error: 'Invalid server configuration entry.' });
            continue;
        }
        try {
            if (entry.command) {
                const { fetchToolsFromStdioServer } = await import('./liveClient.js');
                const tools = await fetchToolsFromStdioServer(entry.command, entry.args ?? [], undefined, entry.env, serverName);
                results.push({ serverName, tools });
            }
            else if (entry.url) {
                const { fetchToolsFromRemoteServer, fetchToolsFromSseServer } = await import('./liveClient.js');
                const fetchTools = entry.type === 'sse' ? fetchToolsFromSseServer : fetchToolsFromRemoteServer;
                const tools = await fetchTools(entry.url, entry.headers);
                results.push({ serverName, tools });
            }
            else {
                results.push({ serverName, tools: [], error: 'Server entry must specify either "command" or "url".' });
            }
        }
        catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            results.push({ serverName, tools: [], error: redactEntryError(message, entry) });
        }
    }
    return results;
}
