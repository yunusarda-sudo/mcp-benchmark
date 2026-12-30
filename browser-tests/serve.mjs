import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';

// Serve only the actual checked-in public site assets, never other local files.
// ecosystem-data.js is generated at deploy time, so a small fixture stands in for it.
const assets = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/styles.css', ['styles.css', 'text/css; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/site.js', ['site.js', 'text/javascript; charset=utf-8']],
  ['/ecosystem-data.js', ['../browser-tests/fixtures/ecosystem-data.js', 'text/javascript; charset=utf-8']],
]);

createServer((request, response) => {
  const asset = assets.get(request.url);
  if (!asset || (request.method !== 'GET' && request.method !== 'HEAD')) {
    response.writeHead(404).end();
    return;
  }
  const [file, mime] = asset;
  if (request.method === 'HEAD') {
    response.writeHead(200, { 'Content-Type': mime }).end();
    return;
  }
  const stream = createReadStream(new URL('../docs/' + file, import.meta.url));
  stream.on('open', () => {
    response.writeHead(200, { 'Content-Type': mime });
    stream.pipe(response);
  });
  stream.on('error', () => {
    if (!response.headersSent) response.writeHead(500);
    response.end();
  });
}).listen(4173, '127.0.0.1');
