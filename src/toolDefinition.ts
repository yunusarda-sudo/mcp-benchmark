import { McpToolDefinition } from './types.js';

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const MAX_NAME_IN_ERROR = 64;

/** A tool name is untrusted: quote it, cap it and escape control and bidi characters before it reaches a terminal. */
function quoteName(name: string): string {
  const short = name.length > MAX_NAME_IN_ERROR ? `${name.slice(0, MAX_NAME_IN_ERROR)}…` : name;
  return JSON.stringify(short).replace(/[\p{C}\p{Zl}\p{Zp}]/gu, char =>
    char.split('').map(unit => `\\u${unit.charCodeAt(0).toString(16).padStart(4, '0')}`).join(''));
}

/**
 * Checks what the analyzer needs from a tool read from a file or a live server.
 * Anything else is left for the rules to report. `index` is zero-based.
 */
export function assertToolDefinition(tool: unknown, index: number): asserts tool is McpToolDefinition {
  let location = `Tool ${index + 1}`;
  if (!isRecord(tool) || typeof tool.name !== 'string' || !tool.name.trim()) {
    throw new Error(`${location} must have a non-empty name.`);
  }
  location += ` (${quoteName(tool.name)})`;
  if (tool.description !== undefined && typeof tool.description !== 'string') {
    throw new Error(`${location} description must be a string.`);
  }
  try {
    JSON.stringify(tool);
  } catch {
    throw new Error(`${location} is too deeply nested to analyze.`);
  }
  const schema = tool.inputSchema;
  if (schema === undefined) return;
  if (!isRecord(schema)) throw new Error(`${location} inputSchema must be an object.`);
  if (schema.properties !== undefined && !isRecord(schema.properties)) {
    throw new Error(`${location} inputSchema.properties must be an object.`);
  }
  if (schema.required !== undefined && (!Array.isArray(schema.required) || !schema.required.every(key => typeof key === 'string'))) {
    throw new Error(`${location} inputSchema.required must be an array of strings.`);
  }
}
