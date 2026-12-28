// Text from audited servers, configs and files reaches terminals, CI logs and reports through these.
const MAX_ERROR_LENGTH = 1000;
/** Secrets shorter than this are not searched for: replacing them would garble ordinary text. */
export const MIN_SECRET_LENGTH = 6;
/** The `##` of a log command for GitHub Actions (`##[`) or Azure Pipelines (`##vso[`). */
const LOG_COMMAND = /##(?=(?:vso)?\[)/gi;
const SECRET_NAME = /key|token|secret|pass|pwd|auth|credential|bearer|cookie|webhook|dsn/i;
/** Env values that are no secret, apart from filesystem paths: host names and addresses, and common settings. */
const ORDINARY_VALUE = [
    /^(?:localhost|(?:\d{1,3}\.){3}\d{1,3}|(?:[a-z0-9-]+\.)+[a-z]{2,})(?::\d+)?$/,
    /^(?:production|development|staging|testing|verbose|warning|critical|silent|default|enabled|disabled|sandbox|preview)$/i,
];
/**
 * Programs whose first argument names what they run. `subcommand` comes before that name (and may be
 * left out if `optional`); `flags` take no value, while after any other flag the next word may be one.
 */
const LAUNCHERS = {
    node: {},
    python: {},
    uvx: {},
    bunx: {},
    npx: { flags: ['-y', '--yes', '-q', '--quiet'] },
    bun: { subcommand: 'run', optional: true },
    deno: { subcommand: 'run', optional: true },
    uv: { subcommand: 'run' },
    pnpm: { subcommand: 'dlx' },
    yarn: { subcommand: 'dlx' },
    docker: { subcommand: 'run', flags: ['-i', '-t', '-it', '--interactive', '--init', '--rm'] },
    podman: { subcommand: 'run', flags: ['-i', '-t', '-it', '--interactive', '--init', '--rm'] },
};
function unicodeEscape(char) {
    return char.split('').map(unit => `\\u${unit.charCodeAt(0).toString(16).padStart(4, '0')}`).join('');
}
/** One inert line: control and invisible characters and log commands are escaped. */
export function escapeText(text) {
    return text
        // ZWNJ and ZWJ stay: emoji and several scripts need them.
        .replace(/(?![\u200c\u200d])[\p{C}\p{Zl}\p{Zp}]/gu, char => {
        const json = JSON.stringify(char).slice(1, -1);
        return json === char ? unicodeEscape(char) : json;
    })
        .replace(LOG_COMMAND, '#\\u0023');
}
export function errorText(message) {
    const text = escapeText(message);
    return text.length > MAX_ERROR_LENGTH ? `${text.slice(0, MAX_ERROR_LENGTH)}…` : text;
}
/** JSON.stringify leaves DEL, C1, bidi controls and log commands raw; escaping them in the text keeps every value. */
export function inertJson(value) {
    return JSON.stringify(value, null, 2)
        .replace(/[\u007f-\u009f\u2028\u2029\p{Bidi_Control}]/gu, unicodeEscape)
        .replace(LOG_COMMAND, '#\\u0023');
}
/** A URL as it may be shown or written: without user name, password, query or fragment. */
export function redactUrl(url) {
    try {
        const parsed = new URL(url);
        if (parsed.host) {
            if (!(parsed.username || parsed.password || parsed.search || parsed.hash))
                return url;
            parsed.username = parsed.password = parsed.search = parsed.hash = '';
            return parsed.href;
        }
    }
    catch {
        // Not a URL, but it is still echoed back.
    }
    return url.replace(/[?#].*/s, '').replace(/[^/]+/g, segment => segment.slice(segment.lastIndexOf('@') + 1));
}
/** `URL.canParse` needs Node 18.17; the package supports 18.0. */
function isUrl(text) {
    try {
        return Boolean(new URL(text));
    }
    catch {
        return false;
    }
}
/** Header values as sent, and without a leading scheme such as `Bearer` or `Basic`. */
export function headerSecrets(headers) {
    return Object.values(headers ?? {}).map(String).flatMap(value => [value, value.trim().replace(/^\S+\s+/, '')]);
}
function recode(recoder, text) {
    try {
        return recoder(text);
    }
    catch {
        return text;
    }
}
/** The forms a secret may be echoed in: as given, URL-encoded, decoded, JSON-escaped, and line by line. */
export function secretForms(secrets) {
    const forms = secrets
        .map(String)
        .flatMap(secret => [secret, ...secret.split(/\r?\n/)])
        .filter(secret => secret.length >= MIN_SECRET_LENGTH)
        .flatMap(secret => [
        secret,
        recode(encodeURIComponent, secret),
        recode(decodeURIComponent, secret),
        JSON.stringify(secret).slice(1, -1),
    ]);
    // Longest first, so that a secret containing another one is not left half masked.
    return [...new Set(forms)].sort((a, b) => b.length - a.length);
}
export function maskSecrets(text, forms) {
    return forms.reduce((masked, secret) => masked.split(secret).join('***'), text);
}
function urlSecrets(url) {
    const userinfo = /\/\/([^/?#]*)@/.exec(url)?.[1] ?? '';
    const queries = [/\?([^#]*)/.exec(url)?.[1] ?? ''];
    const secrets = [/#(.*)/s.exec(url)?.[1] ?? '', userinfo, ...userinfo.split(':')];
    if (isUrl(url)) {
        const { username, password, search, hash, searchParams } = new URL(url);
        queries.push(search.slice(1));
        secrets.push(username, password, hash.slice(1), ...searchParams.values());
    }
    const pairs = queries.flatMap(query => query.split('&').map(pair => pair.slice(pair.indexOf('=') + 1)));
    return [...secrets, ...queries, ...pairs];
}
/** `urlSecrets` and the path, where webhook URLs carry the token: whole and one segment at a time. */
function urlSecretsAndPath(url) {
    const written = /:\/\/[^/?#]*([^?#]*)/.exec(url)?.[1] ?? '';
    const paths = [written, isUrl(url) ? new URL(url).pathname : ''];
    return [...urlSecrets(url), ...paths, ...paths.flatMap(path => path.split('/'))];
}
/** The rest of a word from its first URL on. Split, because one pattern for it is quadratic on long words. */
function urlIn(word) {
    const parts = word.split('://');
    for (let index = 0; index < parts.length - 1; index++) {
        const scheme = parts[index].split(/[^a-z0-9+.-]/i).at(-1)?.replace(/^[^a-z]+/i, '');
        if (scheme)
            return [scheme, ...parts.slice(index + 1)].join('://');
    }
    return undefined;
}
/**
 * The secrets in a command line, to remove from errors and server stderr. Best effort: it knows URLs,
 * `-H`/`--header` values and arguments named like credentials, and will miss a secret given any other way.
 * This is why the command is shown with `displayCommand`, which does not rely on it.
 */
export function commandSecrets(words) {
    return words.flatMap((word, index) => {
        const previous = words[index - 1] ?? '';
        const [, name = '', value = ''] = /^([^=\s]+)=(.*)/s.exec(word) ?? [];
        // Read both ways: padded base64 after a flag also looks like an assignment.
        const flagged = previous.startsWith('-') && !previous.includes('=') && SECRET_NAME.test(previous);
        const header = previous === '-H' || previous === '--header' ? word : name === '--header' ? value : '';
        const colon = header.indexOf(':');
        const url = urlIn(word);
        return [
            ...(flagged ? [word] : []),
            ...(SECRET_NAME.test(name) ? [value] : []),
            ...(colon > 0 ? headerSecrets({ header: header.slice(colon + 1).trim() }) : []),
            ...(url ? (flagged || SECRET_NAME.test(name) ? urlSecretsAndPath(url) : urlSecrets(url)) : []),
        ];
    });
}
/** A word that can name a script or package: no URL, assignment, sentence or `user@host`. */
function isName(word) {
    if (/:\/\/|=|\s|:[^/\\]*@/.test(word))
        return false;
    // An `@` may only open an npm scope or start a version.
    const bare = word
        .replace(/^@[\w.-]+\//, '')
        .replace(/@(?:[~^]?v?\d+(?:\.\d+){0,2}(?:[-+][\w.-]+)?|latest|next|beta|alpha|canary)$/i, '');
    return !bare.includes('@');
}
/**
 * The part of a command line that is safe to show: the executable and, for a known launcher, the
 * script or package it runs. Anything else may carry a credential, so it is left out and marked
 * with `…`. A command with nothing to leave out is returned as typed.
 */
export function displayCommand(command, words) {
    const start = words.findIndex(word => !/^[A-Za-z_]\w*=/.test(word));
    const executable = words[start];
    if (executable === undefined || /:\/\/|=/.test(executable))
        return '…';
    const base = executable.split(/[\\/]/).pop();
    const launcher = base.toLowerCase().replace(/\.(exe|cmd)$/, '').replace(/^python[\d.]+$/, 'python');
    const shown = [base];
    if (Object.hasOwn(LAUNCHERS, launcher)) {
        const { subcommand, optional, flags } = LAUNCHERS[launcher];
        let expected = subcommand;
        for (const word of words.slice(start + 1)) {
            if (word === '-m' && launcher === 'python') {
                shown.push(word);
            }
            else if (word.startsWith('-')) {
                // A flag with its value attached, or with none, is skipped; after another one nothing is certain.
                if (!word.includes('=') && !flags?.includes(word))
                    break;
            }
            else if (word === expected) {
                shown.push(word);
                expected = undefined;
            }
            else {
                if ((!expected || optional) && isName(word))
                    shown.push(word);
                break;
            }
        }
    }
    return shown.length === words.length ? command : `${shown.join(' ')} …`;
}
/**
 * Whether the whole value is plainly a path: not `//…`, without the signs of a URL or of base64,
 * and with two segments or a file extension, as `/c2VjcmV0` may be a secret.
 */
function isPath(value) {
    const rest = /^(?!\/\/)(?:\.{0,2}\/|~\/|[A-Za-z]:[\\/])([^@=+?]*)$/.exec(value)?.[1];
    const segments = rest?.split(/[\\/]/).filter(Boolean) ?? [];
    return segments.length > 1 || /\.[A-Za-z0-9]{1,8}$/.test(segments[0] ?? '');
}
/**
 * The `env` values of a server to mask: all of a URL but its scheme, host and port, and, under a name like
 * a credential or for a URL that does not parse, the whole value too. Under another name, anything else
 * that does not look ordinary.
 */
export function envSecrets(env) {
    return Object.entries(env ?? {}).flatMap(([name, raw]) => {
        const value = String(raw);
        const secretName = SECRET_NAME.test(name);
        if (value.includes('://')) {
            // Only a URL that parses, under another name, leaves its scheme, host and port readable.
            const plain = !secretName && isUrl(value) && /^[a-z][a-z0-9+.-]*:\/\//i.test(value);
            return [...(plain ? [] : [value]), ...urlSecretsAndPath(value)];
        }
        if (secretName)
            return [value];
        return isPath(value) || ORDINARY_VALUE.some(pattern => pattern.test(value)) ? [] : [value];
    });
}
/**
 * Removes credentials from an error that quotes them, or that a server filled with the request.
 * `secrets` are header, environment or argument values that the server was given.
 */
export function redactError(message, url, secrets = []) {
    if (url === undefined)
        return maskSecrets(message, secretForms(secrets));
    let shown = message.split(url).join(redactUrl(url));
    if (isUrl(url))
        shown = shown.split(new URL(url).href).join(redactUrl(new URL(url).href));
    // Before the URLs are cut out below, which could split a secret and leave its end behind.
    shown = maskSecrets(shown, secretForms([...secrets, ...urlSecrets(url)]));
    return shown.replace(/https?:\/\/[^\s"'<>()]+/gi, redactUrl);
}
