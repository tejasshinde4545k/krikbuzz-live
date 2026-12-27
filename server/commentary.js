// One line per ball. Runs after the ball is already on fans' screens, so it can never delay the feed.
// The model sees only ball data, and its line is rejected if it says anything the data does not support.
import { createHash } from 'node:crypto';
import { parseJson } from './llm.js';
import { TEAMS } from './simulator.js';
import { oversText } from '../shared/cricket.js';

const PLAYERS = TEAMS.flatMap((t) => t.players);
const WORDS = { two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12 };

export function templateLine(b) {
  const who = `${b.bowler} to ${b.batter}`;
  if (b.wicket) {
    const by = b.wicket.fielder ? ` (${b.wicket.fielder})` : '';
    return `${who}: OUT! ${b.wicket.player} is ${b.wicket.type}${by}.`;
  }
  if (b.extraType === 'wide') return `${who}: wide, one extra.`;
  if (b.extraType === 'noball') return `${who}: no ball${b.runs ? `, plus ${b.runs} off the bat` : ''}.`;
  if (b.extraType) return `${who}: one ${b.extraType === 'bye' ? 'bye' : 'leg bye'}.`;
  if (b.runs === 6) return `${who}: SIX! Cleared the rope.`;
  if (b.runs === 4) return `${who}: FOUR! Races to the boundary.`;
  return `${who}: ${b.runs === 0 ? 'no run' : b.runs === 1 ? 'a single' : `${b.runs} runs`}.`;
}

export function isGrounded(line, b) {
  if (typeof line !== 'string' || line.length < 8 || line.length > 180 || /\n/.test(line)) return false;
  const low = line.toLowerCase();
  const allowedNames = [b.batter, b.bowler, b.wicket?.player, b.wicket?.fielder].filter(Boolean).join(' ').toLowerCase();
  if (PLAYERS.some((p) => p.toLowerCase().split(' ').some((part) => !allowedNames.includes(part) && new RegExp(`\\b${part}\\b`).test(low)))) return false;
  const allowed = new Set([b.runs, b.totalRuns, b.extras, b.over, b.ball, b.score.runs, b.score.wickets]);
  const said = [...low.matchAll(/\d+/g)].map((m) => Number(m[0]));
  for (const [w, n] of Object.entries(WORDS)) if (new RegExp(`\\b${w}\\b`).test(low)) said.push(n);
  if (said.some((n) => !allowed.has(n))) return false;
  if (!b.wicket && /\b(out|wicket|bowled him|caught|stumped|lbw|dismiss\w*)\b/.test(low)) return false;
  if (b.runs !== 4 && /\b(four|boundary)\b/.test(low)) return false;
  if (b.runs !== 6 && /\b(six|maximum)\b/.test(low)) return false;
  return !/\b(fifty|century|hundred|half-century|hat-?trick|record|career|milestone|partnership|dozen)\b/.test(low);
}

const SYSTEM = `You write punchy T20 cricket commentary. For each ball in the JSON array write ONE line under 120 characters.
Use ONLY facts in that ball's JSON. No statistics, scores, milestones, history, shot direction or other players.
Reply with only a JSON array of strings, one per ball, in the same order.`;

const facts = (b) => ({ over: oversText((b.over - 1) * 6 + b.ball - 1), batter: b.batter, bowler: b.bowler, runsOffBat: b.runs, extra: b.extraType, wicket: b.wicket });
const keyOf = (b) => createHash('sha1').update(JSON.stringify([facts(b), b.totalRuns])).digest('hex');

export function createCommentator({ db, llm, bus, rpm }) {
  let queue = [], timer = null, busy = false;

  async function emit(b, text, source) {
    await db.query('UPDATE balls SET commentary=$3 WHERE match_id=$1 AND seq=$2', [b.matchId, b.seq, text]);
    bus.publish({ matchId: b.matchId, msg: { type: 'commentary', seq: b.seq, text, source } });
  }

  async function drain() {
    if (busy || !queue.length || !llm.available(0.7)) {
      // never let fans wait: anything older than 8s gets the data-only line
      const stale = queue.filter((b) => Date.now() - b.queuedAt > 8000);
      queue = queue.filter((b) => !stale.includes(b));
      for (const b of stale) await emit(b, templateLine(b), 'template');
      return;
    }
    busy = true;
    const batch = queue.splice(0, 6);
    try {
      const lines = parseJson(await llm.complete(SYSTEM, JSON.stringify(batch.map(facts)), { share: 0.7, timeoutMs: 7000 }));
      for (const [i, b] of batch.entries()) {
        const line = Array.isArray(lines) && lines.length === batch.length ? lines[i] : null;
        if (isGrounded(line, b)) {
          await db.query('INSERT INTO commentary_cache VALUES($1,$2) ON CONFLICT DO NOTHING', [keyOf(b), line]);
          await emit(b, line, 'ai');
        } else await emit(b, templateLine(b), 'template');
      }
    } finally { busy = false; }
  }

  return {
    async add(ball) {
      if (!llm.enabled) return emit(ball, templateLine(ball), 'template');
      const [hit] = await db.query('SELECT text FROM commentary_cache WHERE key=$1', [keyOf(ball)]);
      if (hit) return emit(ball, hit.text, 'ai');
      queue.push({ ...ball, queuedAt: Date.now() });
      // spread calls across the minute; several balls share one call
      timer ??= setInterval(() => drain().catch((e) => console.error('commentary', e.message)), Math.max(1000, 60000 / rpm));
    },
    close() { clearInterval(timer); },
  };
}
