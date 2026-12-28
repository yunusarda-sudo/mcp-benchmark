import { escapeText } from './safeText.js';
import { McpToolDefinition } from './types.js';

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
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
  // Quoted and inert, as it is untrusted; whole, so that a secret in it is found and masked where printed.
  location += ` (${escapeText(JSON.stringify(tool.name))})`;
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
