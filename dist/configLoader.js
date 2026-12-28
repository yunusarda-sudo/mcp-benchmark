import fs from 'node:fs';
import path from 'node:path';
import { commandSecrets, envSecrets, headerSecrets, redactError } from './safeText.js';
/**
 * Parses a client config as JSONC: `//` and block comments plus trailing
 * commas are allowed, as editors such as VS Code permit in mcp.json.
 * Comment and comma handling never touches string contents, so values like
 * "https://example.com" survive unchanged. Comments are blanked out rather
 * than removed, keeping line and column numbers in parse errors accurate.
 */
export function parseJsonc(content) {
    const chars = [...content];
    let inString = false;
    for (let i = 0; i < chars.length; i++) {
        const ch = chars[i];
        if (inString) {
            if (ch === '\\')
                i++;
            else if (ch === '"')
                inString = false;
            continue;
        }
        if (ch === '"') {
            inString = true;
        }
        else if (ch === '/' && chars[i + 1] === '/') {
            while (i < chars.length && chars[i] !== '\n')
                chars[i++] = ' ';
            i--;
        }
        else if (ch === '/' && chars[i + 1] === '*') {
            chars[i] = chars[i + 1] = ' ';
            i += 2;
            while (i < chars.length && !(chars[i] === '*' && chars[i + 1] === '/')) {
                if (chars[i] !== '\n')
                    chars[i] = ' ';
                i++;
            }
            if (i < chars.length)
                chars[i] = chars[i + 1] = ' ';
            i++;
        }
    }
    const stripped = chars.join('');
    let json = '';
    inString = false;
    for (let i = 0; i < stripped.length; i++) {
        const ch = stripped[i];
        if (inString) {
            json += ch;
            if (ch === '\\' && i + 1 < stripped.length)
                json += stripped[++i];
            else if (ch === '"')
                inString = false;
            continue;
        }
        if (ch === '"')
            inString = true;
        if (ch === ',') {
            let next = i + 1;
            while (next < stripped.length && /\s/.test(stripped[next]))
                next++;
            if (stripped[next] === '}' || stripped[next] === ']')
                continue;
        }
        json += ch;
    }
    try {
        return JSON.parse(json);
    }
    catch (error) {
        // Node quotes the text around the error, which may be a credential.
        throw new SyntaxError(error.message.replace(/, (?:\.{3})?".*is not valid JSON$/s, ' in JSON'));
    }
}
/** The server entries of a client configuration file, without contacting any of them. */
export function readConfigServers(configPath) {
    const resolved = path.resolve(configPath);
    let parsed;
    try {
        const content = fs.readFileSync(resolved, 'utf8');
        parsed = parseJsonc(content);
    }
    catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        throw new Error(`Failed to read configuration file at ${resolved}: ${message}`);
    }
    const servers = parsed?.mcpServers || parsed?.servers;
    if (!servers || typeof servers !== 'object' || Array.isArray(servers)) {
        throw new Error(`Invalid MCP configuration at ${resolved}: expected "mcpServers" or "servers" object.`);
    }
    return servers;
}
/** An error about a server, without the credentials its entry gave it. */
export function redactEntryError(message, entry) {
    // The config is not validated, so any field can have any type.
    if (!entry.command)
        return redactError(message, String(entry.url ?? ''), headerSecrets(entry.headers));
    const words = [entry.command, entry.args ?? []].flat().map(String);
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
