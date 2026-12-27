// Pure scoring rules, used by BOTH the server and the web client so they can never disagree.
export const BUCKETS = ['0-5', '6-10', '11+'];
export const bucketOf = (runs) => (runs <= 5 ? '0-5' : runs <= 10 ? '6-10' : '11+');
export function predictionPoints(picked, runs) {
  const distance = Math.abs(BUCKETS.indexOf(picked) - BUCKETS.indexOf(bucketOf(runs)));
  return distance === 0 ? 10 : distance === 1 ? 3 : 0;
}
export const oversText = (legal) => `${Math.floor(legal / 6)}.${legal % 6}`;
export const runRate = (runs, legal) => (legal ? Math.round((runs * 600) / legal) / 100 : 0);

const BOWLER_WICKETS = new Set(['bowled', 'caught', 'lbw', 'stumped']);

export function inningsCard(balls) {
  const bat = new Map(), bowl = new Map(), overs = new Map();
  const card = { runs: 0, wickets: 0, legalBalls: 0, extras: 0, fours: 0, sixes: 0, fallOfWickets: [] };
  const batter = (n) => bat.get(n) ?? bat.set(n, { name: n, runs: 0, balls: 0, fours: 0, sixes: 0, out: null }).get(n);
  const bowler = (n) => bowl.get(n) ?? bowl.set(n, { name: n, legalBalls: 0, runs: 0, wickets: 0 }).get(n);
  for (const b of balls) {
    const s = batter(b.batter); batter(b.nonStriker);
    const w = bowler(b.bowler);
    card.runs += b.totalRuns; card.extras += b.extras;
    if (b.legal) { card.legalBalls++; w.legalBalls++; }
    if (b.extraType !== 'wide') s.balls++;
    s.runs += b.runs;
    if (b.runs === 4) { s.fours++; card.fours++; }
    if (b.runs === 6) { s.sixes++; card.sixes++; }
    // byes and leg byes are not charged to the bowler
    w.runs += b.extraType === 'bye' || b.extraType === 'legbye' ? 0 : b.totalRuns;
    overs.set(b.over, (overs.get(b.over) ?? 0) + b.totalRuns);
    if (b.wicket) {
      card.wickets++;
      batter(b.wicket.player).out = b.wicket.type === 'run out' ? 'run out' : `${b.wicket.type} b ${b.bowler}`;
      if (BOWLER_WICKETS.has(b.wicket.type)) w.wickets++;
      card.fallOfWickets.push({ player: b.wicket.player, runs: card.runs, overs: oversText(card.legalBalls) });
    }
  }
  return {
    ...card,
    overs: oversText(card.legalBalls),
    runRate: runRate(card.runs, card.legalBalls),
    battingTeam: balls[0]?.battingTeam ?? null,
    bowlingTeam: balls[0]?.bowlingTeam ?? null,
    batting: [...bat.values()].map((p) => ({ ...p, strikeRate: p.balls ? Math.round((p.runs * 10000) / p.balls) / 100 : 0 })),
    bowling: [...bowl.values()].map((p) => ({ ...p, overs: oversText(p.legalBalls), economy: runRate(p.runs, p.legalBalls) })),
    overRuns: [...overs].map(([over, runs]) => ({ over, runs })),
  };
}

/** Scorecard for one game (one loop of the demo) from its balls in seq order. */
export function scorecard(balls) {
  const innings = [1, 2].map((n) => balls.filter((b) => b.innings === n)).filter((x) => x.length).map(inningsCard);
  const target = innings.length === 2 ? innings[0].runs + 1 : null;
  let chase = null;
  if (target) {
    const c = innings[1];
    const ballsLeft = 120 - c.legalBalls, need = Math.max(0, target - c.runs);
    chase = { target, need, ballsLeft, requiredRate: need && ballsLeft ? runRate(need, ballsLeft) : 0 };
  }
  return { innings, chase };
}
