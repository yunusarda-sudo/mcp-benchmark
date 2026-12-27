/** Secrets shorter than this are not searched for: replacing them would garble ordinary text. */
export declare const MIN_SECRET_LENGTH = 6;
/** One inert line: control and invisible characters and log commands are escaped. */
export declare function escapeText(text: string): string;
export declare function errorText(message: string): string;
/** JSON.stringify leaves DEL, C1, bidi controls and log commands raw; escaping them in the text keeps every value. */
export declare function inertJson(value: unknown): string;
/** A URL as it may be shown or written: without user name, password, query or fragment. */
export declare function redactUrl(url: string): string;
/** Header values as sent, and without a leading scheme such as `Bearer` or `Basic`. */
export declare function headerSecrets(headers?: Record<string, unknown>): string[];
export declare function commandSecrets(words: string[]): string[];
/** A command line as it may be shown or written. Without credential arguments it is returned unchanged. */
export declare function maskCommand(command: string): string;
/** The forms a secret may be echoed in: as given, URL-encoded, decoded, and line by line. */
export declare function secretForms(secrets: unknown[]): string[];
export declare function maskSecrets(text: string, forms: string[]): string;
/**
 * Removes credentials from an error that quotes them, or that a server filled with the request.
 * `secrets` are header, environment or argument values that the server was given.
 */
export declare function redactError(message: string, url?: string, secrets?: string[]): string;
