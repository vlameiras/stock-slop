// Pure leaderboard logic shared by the Cloudflare Worker and the local dev server (no Cloudflare imports here).
export const BOARD_LIMIT = 25;        // rows returned to clients
export const MAX_ROWS_PER_DAY = 2000; // rows kept per daily board

export const isDate = v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v + 'T00:00:00Z'));
export const todayUtc = (now = Date.now()) => new Date(now).toISOString().slice(0, 10);

// Boards for yesterday/today/tomorrow (UTC) are accepted so players in any timezone can finish their run.
export function dateInWindow(date, now = Date.now()) {
  const diff = Math.abs(Date.parse(date + 'T00:00:00Z') - Date.parse(todayUtc(now) + 'T00:00:00Z'));
  return diff <= 86_400_000;
}

export function cleanName(raw) {
  const name = String(raw ?? '').replace(/[\u0000-\u001f\u007f<>&"'`]/g, '').replace(/\s+/g, ' ').trim().slice(0, 16);
  return name || 'Anonymous Degen';
}

const num = (v, lo, hi) => (typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi ? v : null);

// Validate a score submission. Scores are self-reported by the browser (this is a casual game), so this only
// rejects values that are impossible, not values that are merely suspicious.
export function parseSubmission(body, now = Date.now()) {
  if (!body || typeof body !== 'object') return { error: 'bad body' };
  if (!isDate(body.date) || !dateInWindow(body.date, now)) return { error: 'bad date' };
  if (typeof body.clientId !== 'string' || !/^[\w-]{8,64}$/.test(body.clientId)) return { error: 'bad client' };
  const score = num(body.score, 0, 1e13);
  const act = num(body.act, 1, 5);
  const days = num(body.days, 0, 5000);
  const level = num(body.level, 1, 500);
  if (score === null || act === null || days === null || level === null) return { error: 'bad numbers' };
  return {
    entry: {
      date: body.date,
      clientId: body.clientId,
      name: cleanName(body.name),
      score: Math.round(score),
      act: Math.floor(act),
      days: Math.floor(days),
      level: Math.floor(level),
      modifier: typeof body.modifier === 'string' ? body.modifier.slice(0, 24).replace(/[^\w-]/g, '') : '',
      won: body.won ? 1 : 0,
    },
  };
}
