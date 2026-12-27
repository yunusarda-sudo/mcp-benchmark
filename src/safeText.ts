// Text from audited servers, configs and files reaches terminals, CI logs and reports through these.

const MAX_ERROR_LENGTH = 1000;
/** Secrets shorter than this are not searched for: replacing them would garble ordinary text. */
export const MIN_SECRET_LENGTH = 6;

/** The `##` of a log command for GitHub Actions (`##[`) or Azure Pipelines (`##vso[`). */
const LOG_COMMAND = /##(?=(?:vso)?\[)/gi;
const SECRET_NAME = /key|token|secret|password|auth/i;

function unicodeEscape(char: string): string {
  return char.split('').map(unit => `\\u${unit.charCodeAt(0).toString(16).padStart(4, '0')}`).join('');
}

/** One inert line: control and invisible characters and log commands are escaped. */
export function escapeText(text: string): string {
  return text
    // ZWNJ and ZWJ stay: emoji and several scripts need them.
    .replace(/(?![\u200c\u200d])[\p{C}\p{Zl}\p{Zp}]/gu, char => {
      const json = JSON.stringify(char).slice(1, -1);
      return json === char ? unicodeEscape(char) : json;
    })
    .replace(LOG_COMMAND, '#\\u0023');
}

export function errorText(message: string): string {
  const text = escapeText(message);
  return text.length > MAX_ERROR_LENGTH ? `${text.slice(0, MAX_ERROR_LENGTH)}…` : text;
}

/** JSON.stringify leaves DEL, C1, bidi controls and log commands raw; escaping them in the text keeps every value. */
export function inertJson(value: unknown): string {
  return JSON.stringify(value, null, 2)
    .replace(/[\u007f-\u009f\u2028\u2029\p{Bidi_Control}]/gu, unicodeEscape)
    .replace(LOG_COMMAND, '#\\u0023');
}

/** A URL as it may be shown or written: without user name, password, query or fragment. */
export function redactUrl(url: string): string {
  try {
    const parsed = new URL(url);
    if (parsed.host) {
      if (!(parsed.username || parsed.password || parsed.search || parsed.hash)) return url;
      parsed.username = parsed.password = parsed.search = parsed.hash = '';
      return parsed.href;
    }
  } catch {
    // Not a URL, but it is still echoed back.
  }
  return url.replace(/[?#].*/s, '').replace(/[^/]*@/, '');
}

/** Header values as sent, and without a leading scheme such as `Bearer` or `Basic`. */
export function headerSecrets(headers: Record<string, unknown> = {}): string[] {
  return Object.values(headers).map(String).flatMap(value => [value, value.trim().replace(/^\S+\s+/, '')]);
}

/** The credential in an argument: `--api-key X`, `--token=X` or `API_KEY=X`. */
function argumentSecret(word: string, previous = ''): string | undefined {
  const assigned = /^([^=\s]+)=(.*)/s.exec(word);
  if (assigned) return SECRET_NAME.test(assigned[1]) ? assigned[2] : undefined;
  const isFlag = previous.startsWith('-') && !previous.startsWith('--no-') && !previous.includes('=');
  return isFlag && SECRET_NAME.test(previous) && !word.startsWith('-') ? word : undefined;
}

export function commandSecrets(words: string[]): string[] {
  return words.flatMap((word, index) => argumentSecret(word, words[index - 1]) ?? []);
}

/** A command line as it may be shown or written. Without credential arguments it is returned unchanged. */
export function maskCommand(command: string): string {
  let previous = '';
  return command.replace(/(?:[^\s"']|"[^"]*"|'[^']*')+/g, raw => {
    const word = raw.replace(/"([^"]*)"|'([^']*)'/g, '$1$2');
    const secret = argumentSecret(word, previous);
    previous = word;
    return secret === undefined ? raw : `${word.slice(0, word.length - secret.length)}***`;
  });
}

function recode(recoder: (text: string) => string, text: string): string {
  try {
    return recoder(text);
  } catch {
    return text;
  }
}

/** The forms a secret may be echoed in: as given, URL-encoded, decoded, and line by line. */
export function secretForms(secrets: unknown[]): string[] {
  const forms = secrets
    .map(String)
    .flatMap(secret => [secret, ...secret.split(/\r?\n/)])
    .filter(secret => secret.length >= MIN_SECRET_LENGTH)
    .flatMap(secret => [secret, recode(encodeURIComponent, secret), recode(decodeURIComponent, secret)]);
  // Longest first, so that a secret containing another one is not left half masked.
  return [...new Set(forms)].sort((a, b) => b.length - a.length);
}

export function maskSecrets(text: string, forms: string[]): string {
  return forms.reduce((masked, secret) => masked.split(secret).join('***'), text);
}

function urlSecrets(url: string): string[] {
  const userinfo = /\/\/([^/?#]*)@/.exec(url)?.[1] ?? '';
  const queries = [/\?([^#]*)/.exec(url)?.[1] ?? ''];
  const secrets = [/#(.*)/s.exec(url)?.[1] ?? '', userinfo, ...userinfo.split(':')];
  if (URL.canParse(url)) {
    const { username, password, search, hash, searchParams } = new URL(url);
    queries.push(search.slice(1));
    secrets.push(username, password, hash.slice(1), ...searchParams.values());
  }
  const pairs = queries.flatMap(query => query.split('&').map(pair => pair.slice(pair.indexOf('=') + 1)));
  return [...secrets, ...queries, ...pairs];
}

/**
 * Removes credentials from an error that quotes them, or that a server filled with the request.
 * `secrets` are header, environment or argument values that the server was given.
 */
export function redactError(message: string, url?: string, secrets: string[] = []): string {
  if (url === undefined) return maskSecrets(message, secretForms(secrets));
  let shown = message.split(url).join(redactUrl(url));
  if (URL.canParse(url)) shown = shown.split(new URL(url).href).join(redactUrl(new URL(url).href));
  // Before the URLs are cut out below, which could split a secret and leave its end behind.
  shown = maskSecrets(shown, secretForms([...secrets, ...urlSecrets(url)]));
  return shown.replace(/https?:\/\/[^\s"'<>()]+/gi, redactUrl);
}
