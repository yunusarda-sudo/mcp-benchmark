// Summarizes how often each diagnostic occurs across the stored registry data.
// Usage: node scripts/ecosystem-findings.mjs [registry/servers dir]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { benchmarkRegistry, hasValidPropertyType } from '../dist/index.js';

const DEFAULT_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'registry', 'servers');

function percentile(sorted, p) {
  return sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] ?? 0;
}

function distribution(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return { p50: percentile(sorted, 0.5), p90: percentile(sorted, 0.9), p99: percentile(sorted, 0.99), max: sorted.at(-1) ?? 0 };
}

export function summarizeFindings(results) {
  const findings = new Map();
  const grades = {};
  let tools = 0;
  let serversWithoutFindings = 0;

  for (const server of results) {
    grades[server.grade] = (grades[server.grade] ?? 0) + 1;
    const serverCodes = new Set();
    for (const tool of server.tools) {
      tools += 1;
      for (const code of new Set((tool.diagnostics ?? []).map((d) => d.code))) {
        const entry = findings.get(code) ?? { code, servers: 0, tools: 0 };
        entry.tools += 1;
        findings.set(code, entry);
        serverCodes.add(code);
      }
    }
    for (const code of serverCodes) findings.get(code).servers += 1;
    if (serverCodes.size === 0) serversWithoutFindings += 1;
  }

  return {
    servers: results.length,
    tools,
    serversWithoutFindings,
    grades,
    toolsPerServer: distribution(results.map((r) => r.toolsAnalyzed)),
    tokensPerServer: distribution(results.map((r) => r.totalTokens)),
    serversOver10kTokens: results.filter((r) => r.totalTokens > 10_000).length,
    findings: [...findings.values()].sort((a, b) => b.servers - a.servers || a.code.localeCompare(b.code)),
  };
}

const containsRef = (schema) =>
  typeof schema === 'object' && schema !== null && (Object.hasOwn(schema, '$ref') || Object.values(schema).some(containsRef));

// Top-level parameters only. "untyped" is what the type rule rejects; the last two counts are subsets of it:
// a $ref at any depth, and enum or const on the parameter itself without a type.
export function countParameters(serversDir) {
  let total = 0;
  let undescribed = 0;
  let untyped = 0;
  let untypedWithRef = 0;
  let untypedEnumOrConst = 0;
  for (const file of fs.readdirSync(serversDir).filter((f) => f.endsWith('.json'))) {
    const { tools = [] } = JSON.parse(fs.readFileSync(path.join(serversDir, file), 'utf8'));
    for (const tool of tools) {
      for (const property of Object.values(tool.inputSchema?.properties ?? {})) {
        total += 1;
        if (!String(property?.description ?? '').trim()) undescribed += 1;
        if (hasValidPropertyType(property, tool.inputSchema)) continue;
        untyped += 1;
        if (containsRef(property)) untypedWithRef += 1;
        if (property?.type === undefined && (property?.enum !== undefined || property?.const !== undefined)) untypedEnumOrConst += 1;
      }
    }
  }
  return { total, undescribed, untyped, untypedWithRef, untypedEnumOrConst };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dir = path.resolve(process.argv[2] ?? DEFAULT_DIR);
  const summary = { ...summarizeFindings(benchmarkRegistry(dir)), topLevelParameters: countParameters(dir) };
  console.log(JSON.stringify(summary, null, 2));
}
