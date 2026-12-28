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
export declare function headerSecrets(headers?: Record<string, unknown> | null): string[];
/** The forms a secret may be echoed in: as given, URL-encoded, decoded, JSON-escaped, and line by line. */
export declare function secretForms(secrets: unknown[]): string[];
export declare function maskSecrets(text: string, forms: string[]): string;
/**
 * The secrets in a command line, to remove from errors and server stderr. Best effort: it knows URLs,
 * `-H`/`--header` values and arguments named like credentials, and will miss a secret given any other way.
 * This is why the command is shown with `displayCommand`, which does not rely on it.
 */
export declare function commandSecrets(words: string[]): string[];
/**
 * The part of a command line that is safe to show: the executable and, for a known launcher, the
 * script or package it runs. Anything else may carry a credential, so it is left out and marked
 * with `…`. A command with nothing to leave out is returned as typed.
 */
export declare function displayCommand(command: string, words: string[]): string;
/**
 * The `env` values of a server to mask: all of a URL but its scheme, host and port, and, under a name like
 * a credential or for a URL that does not parse, the whole value too. Under another name, anything else
 * that does not look ordinary.
 */
export declare function envSecrets(env?: Record<string, unknown> | null): string[];
/**
 * Removes credentials from an error that quotes them, or that a server filled with the request.
 * `secrets` are header, environment or argument values that the server was given.
 */
export declare function redactError(message: string, url?: string, secrets?: string[]): string;
