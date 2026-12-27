/** One inert line: control and invisible characters and the `##[` log command are escaped. */
export declare function escapeText(text: string): string;
export declare function errorText(message: string): string;
/** JSON.stringify leaves DEL, C1, bidi controls and `##[` raw; escaping them in the text keeps every value. */
export declare function inertJson(value: unknown): string;
/** A URL as it may be shown or written: without user name, password, query or fragment. */
export declare function redactUrl(url: string): string;
/** Removes the secret parts of `url` from an error that quotes it, or that a server filled with the request. */
export declare function redactError(message: string, url: string): string;
