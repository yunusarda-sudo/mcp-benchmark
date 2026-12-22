import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport, getDefaultEnvironment } from '@modelcontextprotocol/sdk/client/stdio.js';
import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js';
import {
  StreamableHTTPClientTransport,
  StreamableHTTPError,
} from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { McpToolDefinition } from './types.js';
import { VERSION } from './version.js';

const CLIENT_INFO = { name: 'mcp-benchmark', version: VERSION };
const SESSION_CLOSE_TIMEOUT_MS = 2000;

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, operation: string): Promise<T> {
  let timer: NodeJS.Timeout;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`MCP server operation timed out after ${timeoutMs}ms while ${operation}.`));
    }, timeoutMs);
  });
  return Promise.race([promise, timeoutPromise]).finally(() => clearTimeout(timer));
}

async function listAllTools(client: Client): Promise<McpToolDefinition[]> {
  const tools: McpToolDefinition[] = [];
  const seenCursors = new Set<string>();
  let cursor: string | undefined;
  do {
    const page = await client.listTools(cursor === undefined ? undefined : { cursor });
    for (const tool of page.tools) {
      tools.push(tool);
    }
    cursor = page.nextCursor;
    if (cursor !== undefined) {
      if (seenCursors.has(cursor)) throw new Error('MCP server returned a repeated tools/list cursor.');
      seenCursors.add(cursor);
    }
  } while (cursor !== undefined);

  return tools;
}

/**
 * Spawn a local MCP server over stdio, connect to it, and retrieve its live
 * tool definitions. The transport is always closed before returning, even when
 * the server fails to start or errors during the handshake. `env` is added to
 * the small default environment (PATH, HOME, ...); nothing else is inherited.
 */
export async function fetchToolsFromStdioServer(
  command: string,
  args: string[] = [],
  timeoutMs: number = 20000,
  env?: Record<string, string>
): Promise<McpToolDefinition[]> {
  // Merged here because older SDK versions replace the defaults, losing PATH, when env is set.
  const transport = new StdioClientTransport({ command, args, env: { ...getDefaultEnvironment(), ...env } });
  const client = new Client(CLIENT_INFO);

  try {
    return await withTimeout(
      (async () => {
        await client.connect(transport);
        return await listAllTools(client);
      })(),
      timeoutMs,
      `executing stdio command "${command}"`
    );
  } finally {
    await transport.close();
  }
}

/**
 * Connect to a remote MCP server over the legacy HTTP+SSE transport only,
 * retrieve its live tool definitions, and cleanly close the connection.
 */
export async function fetchToolsFromSseServer(
  url: string | URL,
  headers?: Record<string, string>,
  timeoutMs: number = 20000
): Promise<McpToolDefinition[]> {
  const endpoint = typeof url === 'string' ? new URL(url) : url;
  const transport = new SSEClientTransport(endpoint, {
    requestInit: headers ? { headers } : undefined,
  });
  const client = new Client(CLIENT_INFO);

  try {
    return await withTimeout(
      (async () => {
        await client.connect(transport);
        return await listAllTools(client);
      })(),
      timeoutMs,
      `connecting to SSE endpoint "${endpoint.href}"`
    );
  } finally {
    await transport.close();
  }
}

/**
 * Connect to a remote MCP server over Streamable HTTP, retrieve its live tool
 * definitions, and end the session.
 */
export async function fetchToolsFromStreamableHttpServer(
  url: string | URL,
  headers?: Record<string, string>,
  timeoutMs: number = 20000
): Promise<McpToolDefinition[]> {
  const endpoint = typeof url === 'string' ? new URL(url) : url;
  const transport = new StreamableHTTPClientTransport(endpoint, {
    requestInit: headers ? { headers } : undefined,
  });
  const client = new Client(CLIENT_INFO);

  try {
    return await withTimeout(
      (async () => {
        await client.connect(transport);
        return await listAllTools(client);
      })(),
      timeoutMs,
      `connecting to Streamable HTTP endpoint "${endpoint.href}"`
    );
  } finally {
    if (transport.sessionId !== undefined) {
      // Best effort: the tools are already fetched, so a failed DELETE is not an error.
      await withTimeout(transport.terminateSession(), SESSION_CLOSE_TIMEOUT_MS, 'closing the session').catch(
        () => undefined
      );
    }
    await transport.close();
  }
}

/**
 * True when the response to the first POST suggests a legacy HTTP+SSE server.
 * Auth failures, timeouts and rate limits would fail the same way over SSE, so
 * they are reported as they are.
 */
function shouldFallBackToSse(error: unknown): boolean {
  if (!(error instanceof StreamableHTTPError) || error.code === undefined) return false;
  return error.code >= 400 && error.code < 500 && ![401, 403, 408, 429].includes(error.code);
}

/**
 * Fetch tool definitions from a remote MCP server. Tries Streamable HTTP first
 * and falls back to legacy HTTP+SSE when the endpoint rejects it. `timeoutMs`
 * covers both attempts.
 */
export async function fetchToolsFromRemoteServer(
  url: string | URL,
  headers?: Record<string, string>,
  timeoutMs: number = 20000
): Promise<McpToolDefinition[]> {
  const startedAt = Date.now();
  try {
    return await fetchToolsFromStreamableHttpServer(url, headers, timeoutMs);
  } catch (streamableError) {
    if (!shouldFallBackToSse(streamableError)) throw streamableError;
    const remainingMs = Math.max(1, timeoutMs - (Date.now() - startedAt));
    try {
      return await fetchToolsFromSseServer(url, headers, remainingMs);
    } catch (sseError) {
      const describe = (error: unknown) => (error instanceof Error ? error.message : String(error));
      throw new Error(
        `Could not connect over Streamable HTTP (${describe(streamableError)}) or legacy HTTP+SSE (${describe(sseError)}).`,
        { cause: sseError }
      );
    }
  }
}
