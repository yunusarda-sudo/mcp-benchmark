// A stdio server without the SDK's types, so it can send tool lists a typed server cannot.
// argv[2] is a JSON array of tools/list results, one per page; the cursor is the page index.
import { createInterface } from 'node:readline';

const pages = JSON.parse(process.argv[2]);
const send = (id, result) => console.log(JSON.stringify({ jsonrpc: '2.0', id, result }));

createInterface({ input: process.stdin }).on('line', (line) => {
  const { id, method, params } = JSON.parse(line);
  if (method === 'initialize') {
    send(id, { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'raw', version: '1.0.0' } });
  }
  if (method === 'tools/list') send(id, pages[Number(params?.cursor ?? 0)]);
});
