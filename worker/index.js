// Cloudflare Worker for the Daily run leaderboard. Everything else is served as static assets (see wrangler.jsonc:
// only /api/* runs this Worker). One Durable Object per UTC date holds that day's scores in SQLite.
import { DurableObject } from 'cloudflare:workers';
import { BOARD_LIMIT, MAX_ROWS_PER_DAY, dateInWindow, isDate, parseSubmission } from './core.js';

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

export class Leaderboard extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS scores (
          client_id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          score REAL NOT NULL,
          act INTEGER NOT NULL,
          days INTEGER NOT NULL,
          level INTEGER NOT NULL,
          modifier TEXT NOT NULL,
          won INTEGER NOT NULL,
          at INTEGER NOT NULL
        )`);
      this.ctx.storage.sql.exec('CREATE INDEX IF NOT EXISTS by_score ON scores (score DESC)');
    });
  }

  top(limit = BOARD_LIMIT) {
    const sql = this.ctx.storage.sql;
    const entries = sql
      .exec(
        'SELECT client_id AS clientId, name, score, act, days, level, modifier, won FROM scores ORDER BY score DESC, at ASC LIMIT ?',
        limit,
      )
      .toArray();
    const total = sql.exec('SELECT COUNT(*) AS n FROM scores').one().n;
    return { entries, total };
  }

  // One row per player per day; a better score replaces a worse one.
  submit(entry) {
    const sql = this.ctx.storage.sql;
    sql.exec(
      `INSERT INTO scores (client_id, name, score, act, days, level, modifier, won, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(client_id) DO UPDATE SET name = excluded.name, score = excluded.score, act = excluded.act,
         days = excluded.days, level = excluded.level, modifier = excluded.modifier, won = excluded.won, at = excluded.at
       WHERE excluded.score > scores.score`,
      entry.clientId, entry.name, entry.score, entry.act, entry.days, entry.level, entry.modifier, entry.won, Date.now(),
    );
    // keep the table bounded: drop everything below the top MAX_ROWS_PER_DAY
    sql.exec('DELETE FROM scores WHERE client_id IN (SELECT client_id FROM scores ORDER BY score DESC, at ASC LIMIT -1 OFFSET ?)', MAX_ROWS_PER_DAY);
    const mine = sql.exec('SELECT score FROM scores WHERE client_id = ?', entry.clientId).toArray()[0]?.score ?? entry.score;
    const rank = sql.exec('SELECT COUNT(*) AS n FROM scores WHERE score > ?', mine).one().n + 1;
    return { rank, ...this.top() };
  }
}

// Never send other players' client ids back; only flag which row is yours.
function publicBoard(board, me = null) {
  return { ...board, entries: board.entries.map(({ clientId, ...rest }) => ({ ...rest, you: me !== null && clientId === me })) };
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname !== '/api/daily') return json({ error: 'not found' }, 404);

    if (request.method === 'GET') {
      const date = url.searchParams.get('date');
      if (!isDate(date) || !dateInWindow(date)) return json({ error: 'bad date' }, 400);
      const board = await env.LEADERBOARD.getByName(date).top();
      return json({ date, ...publicBoard(board) });
    }

    if (request.method === 'POST') {
      let body;
      try { body = await request.json(); } catch { return json({ error: 'bad json' }, 400); }
      const { entry, error } = parseSubmission(body);
      if (error) return json({ error }, 400);
      const board = await env.LEADERBOARD.getByName(entry.date).submit(entry);
      return json({ date: entry.date, ...publicBoard(board, entry.clientId) });
    }

    return json({ error: 'method not allowed' }, 405);
  },
};
