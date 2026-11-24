// Zero-dependency static file server: `node server.js` → http://localhost:5173
// It also serves /api/daily with an in-memory leaderboard (lost on restart) so the Daily run works locally.
// The deployed game uses the Cloudflare Worker in ./worker instead (`npm run dev:worker` runs that locally).
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BOARD_LIMIT, dateInWindow, isDate, parseSubmission } from './worker/core.js';

const root = fileURLToPath(new URL('./public/', import.meta.url));
const port = Number(process.env.PORT) || 5173;
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.mp3': 'audio/mpeg' };

const boards = new Map(); // date → Map(clientId → entry)

function board(date, me = null) {
  const rows = [...(boards.get(date)?.values() ?? [])].sort((a, b) => b.score - a.score);
  const entries = rows.slice(0, BOARD_LIMIT).map(({ clientId, date: _date, ...rest }) => ({ ...rest, you: me !== null && clientId === me }));
  return { date, entries, total: rows.length };
}

const send = (res, status, data) =>
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(data));

async function api(req, res, url) {
  if (url.pathname !== '/api/daily') return send(res, 404, { error: 'not found' });
  if (req.method === 'GET') {
    const date = url.searchParams.get('date');
    if (!isDate(date) || !dateInWindow(date)) return send(res, 400, { error: 'bad date' });
    return send(res, 200, board(date));
  }
  if (req.method === 'POST') {
    let raw = '';
    for await (const chunk of req) { raw += chunk; if (raw.length > 10_000) return send(res, 413, { error: 'too big' }); }
    let body;
    try { body = JSON.parse(raw); } catch { return send(res, 400, { error: 'bad json' }); }
    const { entry, error } = parseSubmission(body);
    if (error) return send(res, 400, { error });
    const day = boards.get(entry.date) ?? boards.set(entry.date, new Map()).get(entry.date);
    const old = day.get(entry.clientId);
    if (!old || entry.score > old.score) day.set(entry.clientId, entry);
    const mine = day.get(entry.clientId).score;
    const rank = [...day.values()].filter(e => e.score > mine).length + 1;
    return send(res, 200, { rank, ...board(entry.date, entry.clientId) });
  }
  return send(res, 405, { error: 'method not allowed' });
}

createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname.startsWith('/api/')) return api(req, res, url);
  const path = normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, '');
  const file = join(root, path.endsWith('/') ? path + 'index.html' : path);
  if (!file.startsWith(root)) { res.writeHead(403).end(); return; }
  try {
    const body = await readFile(file);
    res.writeHead(200, { 'content-type': types[extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
    res.end(body);
  } catch {
    res.writeHead(404).end('not found');
  }
}).listen(port, () => console.log(`STOCK SLOP running at http://localhost:${port}`));
