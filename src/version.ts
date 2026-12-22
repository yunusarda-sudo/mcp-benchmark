import { readFileSync } from 'node:fs';

/** Package version, read from package.json so it cannot drift between releases. */
export const VERSION = (
  JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string }
).version;
