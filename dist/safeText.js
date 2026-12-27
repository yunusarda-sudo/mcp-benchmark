// Text from audited servers, configs and files reaches terminals, CI logs and reports through these.
const MAX_ERROR_LENGTH = 1000;
/** Secrets shorter than this are not searched for: replacing them would garble ordinary text. */
export const MIN_SECRET_LENGTH = 6;
/** The `##` of a log command for GitHub Actions (`##[`) or Azure Pipelines (`##vso[`). */
const LOG_COMMAND = /##(?=(?:vso)?\[)/gi;
const SECRET_NAME = /key|token|secret|password|passwd|pwd|auth|credential|bearer|cookie/i;
/** Flags that take no value, by launcher. After any other flag the next word may be its value. */
const VALUELESS_FLAGS = {
    docker: ['-i', '-t', '-it', '--interactive', '--init', '--rm'],
    npx: ['-y', '--yes', '-q', '--quiet'],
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
    return url.replace(/[?#].*/s, '').replace(/[^/]*@/, '');
}
/** Header values as sent, and without a leading scheme such as `Bearer` or `Basic`. */
export function headerSecrets(headers = {}) {
    return Object.values(headers).map(String).flatMap(value => [value, value.trim().replace(/^\S+\s+/, '')]);
}
function recode(recoder, text) {
    try {
        return recoder(text);
    }
    catch {
        return text;
    }
}
/** The forms a secret may be echoed in: as given, URL-encoded, decoded, and line by line. */
export function secretForms(secrets) {
    const forms = secrets
        .map(String)
        .flatMap(secret => [secret, ...secret.split(/\r?\n/)])
        .filter(secret => secret.length >= MIN_SECRET_LENGTH)
        .flatMap(secret => [secret, recode(encodeURIComponent, secret), recode(decodeURIComponent, secret)]);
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
    if (URL.canParse(url)) {
        const { username, password, search, hash, searchParams } = new URL(url);
        queries.push(search.slice(1));
        secrets.push(username, password, hash.slice(1), ...searchParams.values());
    }
    const pairs = queries.flatMap(query => query.split('&').map(pair => pair.slice(pair.indexOf('=') + 1)));
    return [...secrets, ...queries, ...pairs];
}
/**
 * The secrets in a command line, to remove from errors and server stderr. Best effort: it knows URLs,
 * `-H`/`--header` values and arguments named like credentials, and will miss a secret given any other way.
 * This is why the command is shown with `displayCommand`, which does not rely on it.
 */
export function commandSecrets(words) {
    return words.flatMap((word, index) => {
        const previous = words[index - 1] ?? '';
        const assigned = /^([^=\s]+)=(.*)/s.exec(word);
        const [name, value] = assigned ? [assigned[1], assigned[2]] : [previous.startsWith('-') ? previous : '', word];
        const header = previous === '-H' || previous === '--header' ? word : name === '--header' ? value : '';
        const colon = header.indexOf(':');
        const url = /[a-z][a-z0-9+.-]*:\/\/.*/is.exec(word)?.[0];
        return [
            ...(SECRET_NAME.test(name) ? [value] : []),
            ...(colon > 0 ? headerSecrets({ header: header.slice(colon + 1).trim() }) : []),
            ...(url ? urlSecrets(url) : []),
        ];
    });
}
/**
 * The part of a command line that is safe to show: the executable and the script or package it runs.
 * Anything else may carry a credential, so it is left out and marked with `…`. A command with
 * nothing to leave out is returned as typed.
 */
export function displayCommand(command, words) {
    const start = words.findIndex(word => !/^[A-Za-z_]\w*=/.test(word));
    const executable = words[start];
    if (executable === undefined || /:\/\/|=/.test(executable))
        return '…';
    const base = executable.split(/[\\/]/).pop();
    const launcher = base.toLowerCase().replace(/\.(exe|cmd)$/, '');
    const shown = [base];
    let subcommand = launcher === 'docker' ? 'run' : undefined;
    for (const word of words.slice(start + 1)) {
        if (word === '-m' && /^python[\d.]*$/.test(launcher)) {
            shown.push(word);
        }
        else if (word.startsWith('-')) {
            // A flag with its value attached, or with none, is skipped; after another one nothing is certain.
            if (!word.includes('=') && !VALUELESS_FLAGS[launcher]?.includes(word))
                break;
        }
        else if (word === subcommand) {
            shown.push(word);
            subcommand = undefined;
        }
        else {
            // No URL, assignment, sentence or `user:password@host`.
            if (!/:\/\/|=|\s|:[^/\\]*@/.test(word))
                shown.push(word);
            break;
        }
    }
    return shown.length === words.length ? command : `${shown.join(' ')} …`;
}
/**
 * Removes credentials from an error that quotes them, or that a server filled with the request.
 * `secrets` are header, environment or argument values that the server was given.
 */
export function redactError(message, url, secrets = []) {
    if (url === undefined)
        return maskSecrets(message, secretForms(secrets));
    let shown = message.split(url).join(redactUrl(url));
    if (URL.canParse(url))
        shown = shown.split(new URL(url).href).join(redactUrl(new URL(url).href));
    // Before the URLs are cut out below, which could split a secret and leave its end behind.
    shown = maskSecrets(shown, secretForms([...secrets, ...urlSecrets(url)]));
    return shown.replace(/https?:\/\/[^\s"'<>()]+/gi, redactUrl);
}
