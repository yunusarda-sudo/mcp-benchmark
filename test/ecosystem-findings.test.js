import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { summarizeFindings, countParameters } from '../scripts/ecosystem-findings.mjs';

const tool = (...codes) => ({ diagnostics: codes.map((code) => ({ code })) });
const server = (grade, totalTokens, tools) => ({ grade, totalTokens, toolsAnalyzed: tools.length, tools });

test('summarizeFindings counts each code once per tool and once per server', () => {
  const summary = summarizeFindings([
    server('A', 100, [tool('x', 'x', 'y'), tool('x')]),
    server('B', 20_000, [tool('x')]),
    server('A', 50, [tool()]),
  ]);
  assert.deepEqual(summary.findings, [
    { code: 'x', servers: 2, tools: 3 },
    { code: 'y', servers: 1, tools: 1 },
  ]);
  assert.equal(summary.tools, 4);
  assert.equal(summary.serversWithoutFindings, 1);
  assert.equal(summary.serversOver10kTokens, 1);
  assert.deepEqual(summary.grades, { A: 2, B: 1 });
});

test('countParameters counts undescribed, untyped, $ref and enum/const parameters', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'findings-'));
  try {
    const properties = { a: { description: 'City name' }, b: { type: 'string' }, c: { description: '  ' } };
    Object.assign(properties, {
      d: { description: 'Deep ref', anyOf: [{ items: { $ref: '#/x' } }, { type: 'null' }] },
      e: { description: 'Mode', enum: ['on'] },
      f: { description: 'Fixed', const: null },
      g: { description: 'Typed enum', type: 'string', enum: ['on'] },
      h: { description: 'Local ref', $ref: '#/$defs/C' },
      i: { description: 'No values', enum: [] },
    });
    fs.writeFileSync(path.join(dir, 's.json'), JSON.stringify({ tools: [{ inputSchema: { properties, $defs: { C: { type: 'string' } } } }, {}] }));
    assert.deepEqual(countParameters(dir), { total: 9, undescribed: 2, untyped: 5, untypedWithRef: 1, untypedEnumOrConst: 2 });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
