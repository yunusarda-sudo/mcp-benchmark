// Trial only: serves pickable.dev through this host, with the one deliberate change that trial/preview.json of the branch names.
import http from 'node:http';

const SITE = 'https://pickable.dev';
const { REPO, BRANCH, GITHUB_TOKEN } = process.env;
let now = { change: 'none', commit: process.env.COMMIT || 'local' };

async function follow() {
  const get = async (path) => (await fetch(`https://api.github.com/repos/${REPO}/${path}`, { headers: { authorization: `Bearer ${GITHUB_TOKEN}` } })).json();
  try {
    const commit = (await get(`commits/${encodeURIComponent(BRANCH)}`)).sha;
    if (!commit || commit === now.commit) return;
    const file = await get(`contents/trial/preview.json?ref=${commit}`);
    now = { change: JSON.parse(Buffer.from(file.content, 'base64')).change, commit };
    console.log('now serving', now);
  } catch (error) {
    console.log('could not read the branch:', error.message);
  }
}

const CHANGES = {
  none: (path, answer) => answer,
  // What hosts such as Vercel add to every preview: must not count as a broken release.
  'preview-noindex': (path, answer) => ({ ...answer, headers: { ...answer.headers, 'x-robots-tag': 'noindex' } }),
  // The home page became an empty shell that only a browser can fill.
  'empty-shell': (path, answer) => (path === '/' ? { ...answer, body: '<!doctype html><html lang="en"><head><title>Pickable</title></head><body><div id="root"></div><script src="/app.js"></script></body></html>' } : answer),
  // The API description is answered with the not-found page of a single-page app.
  'openapi-is-html': (path, answer) => (path === '/openapi.json' ? { status: 200, headers: { 'content-type': 'text/html' }, body: '<!doctype html><title>Pickable</title><div id="root"></div>' } : answer),
  // robots.txt of a staging site went out with the release.
  'robots-closed': (path, answer) => (path === '/robots-served.txt' ? { ...answer, body: 'User-agent: *\nDisallow: /\n' } : answer),
};

const KEEP = ['content-type', 'link', 'location', 'vary', 'www-authenticate', 'mcp-session-id', 'content-security-policy', 'strict-transport-security',
  'x-content-type-options', 'x-frame-options', 'referrer-policy', 'permissions-policy', 'access-control-allow-origin'];

http.createServer(async (request, reply) => {
  const path = request.url.split('?')[0];
  if (!['GET', 'HEAD'].includes(request.method) && !(request.method === 'POST' && path === '/mcp')) return reply.writeHead(405).end();
  try {
    // The tunnel's own host writes its bot rules into any /robots.txt, so ours is served one redirect away.
    if (path === '/robots.txt') return reply.writeHead(302, { location: '/robots-served.txt' }).end();
    const headers = Object.fromEntries(['accept', 'user-agent', 'content-type', 'mcp-session-id', 'mcp-protocol-version'].filter((name) => request.headers[name]).map((name) => [name, request.headers[name]]));
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const got = await fetch(new URL(path === '/robots-served.txt' ? '/robots.txt' : request.url, SITE), { method: request.method, headers, redirect: 'manual', body: chunks.length ? Buffer.concat(chunks) : undefined });
    const answer = (CHANGES[now.change] || CHANGES.none)(path, { status: got.status, headers: Object.fromEntries(KEEP.filter((name) => got.headers.has(name)).map((name) => [name, got.headers.get(name)])),
      body: Buffer.from(await got.arrayBuffer()) });
    console.log(request.method, request.url, answer.status);
    if (answer.headers.location?.startsWith(SITE)) answer.headers.location = answer.headers.location.slice(SITE.length) || '/';
    reply.writeHead(answer.status, { ...answer.headers, 'x-trial-commit': now.commit }).end(answer.body);
  } catch (error) {
    reply.writeHead(502).end(error.message);
  }
}).listen(8080);
if (REPO) setInterval(follow, 8000);
