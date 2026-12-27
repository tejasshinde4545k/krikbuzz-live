// Deterministic T20 ball generator. All state is plain JSON and lives in the database,
// so a restart (or another instance) continues exactly where the match stopped.
export const TEAMS = [
  { name: 'Mumbai Mavericks', players: ['Aarav Mehta', 'Vihaan Rao', 'Kabir Shah', 'Ishaan Nair', 'Reyansh Iyer', 'Arjun Kulkarni', 'Dev Patil', 'Neil Fernandes', 'Om Sawant', 'Yash Gokhale', 'Tanish Bhatt'], bowlers: ['Neil Fernandes', 'Om Sawant', 'Yash Gokhale', 'Tanish Bhatt', 'Dev Patil'] },
  { name: 'Chennai Chargers', players: ['Karthik Raman', 'Surya Menon', 'Adil Khan', 'Pranav Krishnan', 'Harish Babu', 'Manoj Pillai', 'Vikram Selvan', 'Naveen Das', 'Sanjay Murali', 'Ashwin Prabhu', 'Farhan Ali'], bowlers: ['Naveen Das', 'Sanjay Murali', 'Ashwin Prabhu', 'Farhan Ali', 'Vikram Selvan'] },
];
const VARIANTS = 3; // games repeat every 3 loops, so AI commentary gets cached

function random(state) { // mulberry32
  let t = (state.rng = (state.rng + 0x6d2b79f5) | 0);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

function newInnings(state, innings) {
  return { ...state, innings, runs: 0, wickets: 0, legalBalls: 0, striker: 0, nonStriker: 1, nextBatter: 2, target: innings === 2 ? state.runs + 1 : null };
}
export const newGame = (cycle) => newInnings({ cycle, rng: 1000 + ((cycle - 1) % VARIANTS) }, 1);

/** Returns the next delivery and the new state. `force: 'wicket'` is for admin demos. */
export function nextBall(prev, { force } = {}) {
  let state = prev;
  if (state.done) state = state.innings === 1 ? newInnings(state, 2) : newGame(state.cycle + 1);
  state = { ...state, done: false };
  const batting = TEAMS[(state.innings - 1 + state.cycle - 1) % 2];
  const bowling = TEAMS[(state.innings + state.cycle - 1) % 2];
  const overIndex = Math.floor(state.legalBalls / 6);
  const b = {
    cycle: state.cycle, innings: state.innings, over: overIndex + 1, ball: (state.legalBalls % 6) + 1,
    battingTeam: batting.name, bowlingTeam: bowling.name,
    batter: batting.players[state.striker], nonStriker: batting.players[state.nonStriker],
    bowler: bowling.bowlers[overIndex % bowling.bowlers.length],
    runs: 0, extras: 0, extraType: null, wicket: null, legal: true,
  };
  const r = random(state);
  const pickRuns = () => { const x = random(state); return x < 0.34 ? 0 : x < 0.7 ? 1 : x < 0.8 ? 2 : x < 0.81 ? 3 : x < 0.93 ? 4 : 6; };
  if (force === 'wicket' || r < 0.05) {
    const x = random(state);
    const type = x < 0.55 ? 'caught' : x < 0.77 ? 'bowled' : x < 0.88 ? 'lbw' : x < 0.94 ? 'run out' : 'stumped';
    const fielders = bowling.players.filter((p) => p !== b.bowler);
    b.wicket = { type, player: b.batter, fielder: type === 'caught' || type === 'run out' ? fielders[Math.floor(random(state) * fielders.length)] : null };
  } else if (r < 0.09) {
    b.extraType = 'wide'; b.extras = 1; b.legal = false;
  } else if (r < 0.10) {
    b.extraType = 'noball'; b.extras = 1; b.legal = false; b.runs = pickRuns();
  } else if (r < 0.12) {
    b.extraType = random(state) < 0.6 ? 'legbye' : 'bye'; b.extras = 1;
  } else b.runs = pickRuns();
  b.totalRuns = b.runs + b.extras;

  state.runs += b.totalRuns;
  if (b.legal) state.legalBalls++;
  const ran = b.extraType === 'bye' || b.extraType === 'legbye' ? b.extras : b.runs;
  if (ran % 2 === 1) [state.striker, state.nonStriker] = [state.nonStriker, state.striker];
  if (b.wicket) {
    state.wickets++;
    if (state.wickets < 10) state.striker = state.nextBatter++;
  }
  const overComplete = b.legal && state.legalBalls % 6 === 0;
  if (overComplete) [state.striker, state.nonStriker] = [state.nonStriker, state.striker];
  const inningsComplete = state.wickets >= 10 || state.legalBalls >= 120 || (state.target !== null && state.runs >= state.target);
  state.done = inningsComplete;
  b.score = { runs: state.runs, wickets: state.wickets, legalBalls: state.legalBalls, target: state.target };
  return { ball: b, state, overComplete, inningsComplete };
}

/** The one over fans may currently predict: the first that has not started. */
export function openWindow({ cycle, innings, over }, inningsComplete) {
  if (!inningsComplete && over < 20) return { cycle, innings, over: over + 1 };
  return innings === 1 ? { cycle, innings: 2, over: 1 } : { cycle: cycle + 1, innings: 1, over: 1 };
}
