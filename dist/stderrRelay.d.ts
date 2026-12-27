import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
/**
 * Prints a server's stderr with each line made inert, known secrets masked and the output bounded.
 * The transport must have `stderr: 'pipe'`. Call `watchExit` once it has started and `flush` after closing it.
 */
export declare function relayStderr(transport: StdioClientTransport, secrets: string[]): {
    watchExit: () => void;
    flush: () => Promise<void>;
};
