import { ChildProcess } from 'node:child_process';
import { Readable } from 'node:stream';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { escapeText, maskSecrets, secretForms } from './safeText.js';

const MAX_LINE = 2000;
const MAX_NAME = 64;
/** Printed as it arrives. */
const HEAD_CHARS = 32_000;
/** Kept from what follows and printed at the end, where the reason for a crash usually is. */
const TAIL_CHARS = 16_000;
/** How long to wait for the end of stderr after the server has closed. */
const DRAIN_MS = 500;

/**
 * Prints a server's stderr with each line made inert, known secrets masked and the output bounded.
 * Every line starts with `[name]`, so that none can pass for one of ours or start a CI command.
 * The transport must have `stderr: 'pipe'`. Call `watchExit` once it has started and `flush` after closing it.
 */
export function relayStderr(transport: StdioClientTransport, secrets: string[], name: string) {
  const stream = transport.stderr as Readable;
  const prefix = `[${escapeText(name.length > MAX_NAME ? `${name.slice(0, MAX_NAME)}…` : name)}] `;
  const forms = secretForms(secrets);
  // A secret cut off by the line limit would not be found, so that much more is read.
  const overlap = forms[0]?.length ?? 0;
  const tail: string[] = [];
  let line = '';
  let cut = false;
  let printed = 0;
  let kept = 0;
  let omitted = 0;
  let source: Readable | undefined;

  const print = (text: string) => process.stderr.write(`${text}\n`);
  const append = (text: string) => {
    const room = MAX_LINE + overlap - line.length;
    cut ||= text.length > room;
    line += text.slice(0, room);
  };
  const endLine = () => {
    const masked = maskSecrets(line.replace(/\r$/, ''), forms);
    const safe = (cut ? masked.slice(0, Math.max(0, masked.length - overlap)) : masked)
      .split('\t')
      .map(escapeText)
      .join('\t');
    const text = prefix + (cut || safe.length > MAX_LINE ? `${safe.slice(0, MAX_LINE)}…` : safe);
    line = '';
    cut = false;
    if (!tail.length && printed + text.length < HEAD_CHARS) {
      printed += text.length + 1;
      print(text);
      return;
    }
    tail.push(text);
    kept += text.length + 1;
    while (kept > TAIL_CHARS) {
      kept -= tail.shift()!.length + 1;
      omitted++;
    }
  };

  stream.on('pipe', (piped: Readable) => (source = piped));
  stream.setEncoding('utf8');
  // Reading without pause keeps a chatty server from blocking on a full pipe.
  stream.on('data', (chunk: string) => {
    const [first, ...rest] = chunk.split('\n');
    append(first);
    for (const part of rest) {
      endLine();
      append(part);
    }
  });

  // A grandchild may still hold the pipe open, which would keep the server from counting as closed.
  const release = () => source?.destroy();
  const watchExit = () => {
    // The SDK has no exit event. Without this one, an early exit is only noticed at the timeout.
    const child = (transport as unknown as { _process?: ChildProcess })._process;
    child?.once('exit', () => setTimeout(release, DRAIN_MS).unref());
  };

  const flush = () =>
    new Promise<void>(resolve => {
      const finish = () => {
        clearTimeout(timer);
        stream.off('end', finish);
        release();
        if (line) endLine();
        if (omitted) print(`${prefix}… ${omitted} lines omitted`);
        tail.forEach(print);
        resolve();
      };
      const timer = setTimeout(finish, DRAIN_MS);
      if (stream.readableEnded) finish();
      else stream.once('end', finish);
    });

  return { watchExit, flush };
}
