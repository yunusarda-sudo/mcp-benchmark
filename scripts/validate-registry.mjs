import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import Ajv from 'ajv';
import addFormats from 'ajv-formats';
import { escapeText, errorText } from '../dist/safeText.js';

// Check only records added or changed by this submission. Historical entries
// may not meet the current schema, and a deletion needs no validation.
const base = process.argv[2];
if (!base || !/^[a-f0-9]{40}$/.test(base)) {
  console.error('Error: a base revision (full commit SHA) is required.');
  process.exit(1);
}

let files;
try {
  files = execFileSync('git', [
    'diff', '--no-renames', '--name-only', '--diff-filter=ACMRT', '-z',
    base, 'HEAD', '--', 'registry/servers/',
  ], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }).split('\0').filter(Boolean);
} catch (error) {
  console.error(`Error: could not compare base revision: ${errorText(error.message)}`);
  process.exit(1);
}

const schema = JSON.parse(fs.readFileSync(new URL('../registry/schema.json', import.meta.url), 'utf8'));
const ajv = new Ajv({ allErrors: true });
addFormats(ajv);
const validate = ajv.compile(schema);
let invalid = 0;

for (const file of files) {
  const label = escapeText(file);
  let entry;
  try {
    if (!file.endsWith('.json') || !fs.lstatSync(file).isFile()) {
      console.error(`${label}: expected a regular JSON file`);
      invalid++;
      continue;
    }
    entry = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    console.error(`${label}: invalid JSON or unreadable file`);
    invalid++;
    continue;
  }
  if (!validate(entry)) {
    invalid++;
    for (const error of validate.errors ?? []) {
      // For additionalProperties the message does not name the offending key.
      const property = error.params.additionalProperty;
      const message = property === undefined ? error.message : `${error.message}: ${property}`;
      console.error(`${label}: ${escapeText(error.instancePath || '/')} ${errorText(message ?? error.keyword)}`);
    }
  }
}

if (invalid) {
  console.error(`${invalid} of ${files.length} changed registry files failed validation.`);
  process.exitCode = 1;
} else {
  console.log(`Validated ${files.length} registry file${files.length === 1 ? '' : 's'}.`);
}
