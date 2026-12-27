// The write path. One transaction per delivery: lock the match row, store the ball,
// move the prediction window and score finished overs. Only then is the ball published.
import { nextBall, newGame, openWindow } from './simulator.js';
import { predictionPoints } from '../shared/cricket.js';

export const toBall = (r) => ({ type: 'ball', seq: r.seq, matchId: r.match_id, ...r.data, commentary: r.commentary });

export async function ensureMatch(db, id = 'demo') {
  await db.query('INSERT INTO matches(id,title,state) VALUES($1,$2,$3) ON CONFLICT DO NOTHING', [id, 'Mumbai Mavericks vs Chennai Chargers', newGame(1)]);
}

export async function readBalls(db, matchId, since, limit = null) {
  const rows = await db.query('SELECT * FROM balls WHERE match_id=$1 AND seq>$2 ORDER BY seq LIMIT $3', [matchId, since, limit]);
  return rows.map(toBall);
}
export async function gameBalls(db, matchId, cycle) {
  return (await db.query('SELECT * FROM balls WHERE match_id=$1 AND cycle=$2 ORDER BY seq', [matchId, cycle])).map(toBall);
}

export async function bowl(db, matchId, opts) {
  return db.tx(async (q) => {
    const [m] = await q('SELECT * FROM matches WHERE id=$1 FOR UPDATE', [matchId]);
    const { ball, state, overComplete, inningsComplete } = nextBall(m.state, opts);
    const seq = m.last_seq + 1;
    ball.ts = Date.now();
    const open = openWindow(ball, inningsComplete);
    ball.open = open;
    await q('INSERT INTO balls(match_id,seq,cycle,innings,over_no,data) VALUES($1,$2,$3,$4,$5,$6)', [matchId, seq, ball.cycle, ball.innings, ball.over, ball]);
    await q('UPDATE matches SET state=$2,last_seq=$3,cycle=$4,open_cycle=$5,open_innings=$6,open_over=$7 WHERE id=$1',
      [matchId, state, seq, ball.cycle, open.cycle, open.innings, open.over]);
    let settled = 0;
    const where = 'match_id=$1 AND cycle=$2 AND innings=$3';
    const inn = [matchId, ball.cycle, ball.innings];
    if (overComplete) {
      const [{ runs }] = await q(`SELECT COALESCE(SUM((data->>'totalRuns')::int),0)::int AS runs FROM balls WHERE ${where} AND over_no=$4`, [...inn, ball.over]);
      const pending = await q(`SELECT id,bucket FROM predictions WHERE ${where} AND over_no=$4 AND status='open'`, [...inn, ball.over]);
      for (const p of pending) await q("UPDATE predictions SET status='scored', points=$2, actual_runs=$3 WHERE id=$1", [p.id, predictionPoints(p.bucket, runs), runs]);
      settled = pending.length;
    }
    // an innings that ends early voids overs that were cut short or never bowled
    if (inningsComplete) await q(`UPDATE predictions SET status='void' WHERE ${where} AND status='open'`, inn);
    return { ball: { type: 'ball', seq, matchId, ...ball, commentary: null }, settled, inningsComplete };
  });
}

/** Keeps storage bounded on an endlessly looping match. Predictions (the leaderboard) are kept. */
export async function prune(db, matchId, cycle, retain) {
  for (const t of ['balls', 'summaries']) await db.query(`DELETE FROM ${t} WHERE match_id=$1 AND cycle<=$2`, [matchId, cycle - retain]);
}

export async function leaderboard(db, matchId) {
  const rows = await db.query(`SELECT u.id AS "userId", u.name, SUM(p.points)::int AS points,
      COUNT(*) FILTER (WHERE p.points=10)::int AS exact, COUNT(*) FILTER (WHERE p.status='scored')::int AS played
    FROM predictions p JOIN users u ON u.id=p.user_id WHERE p.match_id=$1
    GROUP BY u.id, u.name ORDER BY points DESC, exact DESC, u.id LIMIT 50`, [matchId]);
  return rows.map((r, i) => ({ rank: i + 1, ...r }));
}
