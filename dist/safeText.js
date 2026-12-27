// Text from audited servers, configs and files reaches terminals, CI logs and reports through these.
const MAX_ERROR_LENGTH = 1000;
function unicodeEscape(char) {
    return char.split('').map(unit => `\\u${unit.charCodeAt(0).toString(16).padStart(4, '0')}`).join('');
}
/** One inert line: control and invisible characters and the `##[` log command are escaped. */
export function escapeText(text) {
    return text
        // ZWNJ and ZWJ stay: emoji and several scripts need them.
        .replace(/(?![\u200c\u200d])[\p{C}\p{Zl}\p{Zp}]/gu, char => {
        const json = JSON.stringify(char).slice(1, -1);
        return json === char ? unicodeEscape(char) : json;
    })
        .replace(/##\[/g, '##\\u005b');
}
export function errorText(message) {
    const text = escapeText(message);
    return text.length > MAX_ERROR_LENGTH ? `${text.slice(0, MAX_ERROR_LENGTH)}…` : text;
}
/** JSON.stringify leaves DEL, C1, bidi controls and `##[` raw; escaping them in the text keeps every value. */
export function inertJson(value) {
    return JSON.stringify(value, null, 2)
        .replace(/[\u007f-\u009f\u2028\u2029\p{Bidi_Control}]/gu, unicodeEscape)
        .replace(/##\[/g, '#\\u0023[');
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
/** Removes the secret parts of `url` from an error that quotes it, or that a server filled with the request. */
export function redactError(message, url) {
    const shown = message.split(url).join(redactUrl(url)).replace(/https?:\/\/[^\s"'<>()]+/gi, redactUrl);
    if (!URL.canParse(url))
        return shown;
    const { username, password, search, hash, searchParams } = new URL(url);
    const query = search.slice(1);
    const values = query.split('&').map(pair => pair.slice(pair.indexOf('=') + 1));
    return [query, hash.slice(1), username, password, ...values, ...searchParams.values()]
        // shortcut: very short values stay, as replacing them would garble the message.
        .filter(secret => secret.length >= 4)
        .reduce((text, secret) => text.split(secret).join('***'), shown);
}
