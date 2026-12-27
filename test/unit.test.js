import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scorecard, predictionPoints, bucketOf, oversText } from '../shared/cricket.js';
import { newGame, nextBall, openWindow } from '../server/simulator.js';
import { ruleAbusive } from '../server/moderation.js';
import { isGrounded, templateLine } from '../server/commentary.js';
import { askMatch, REFUSAL } from '../server/ask.js';

const off = { enabled: false };
const game = (n = 600) => { let s = newGame(1); const out = []; for (let i = 0; i < n; i++) { const r = nextBall(s); s = r.state; out.push(r); if (r.inningsComplete && r.ball.innings === 2) break; } return out; };

test('buckets and points', () => {
  assert.deepEqual([0, 5, 6, 10, 11].map(bucketOf), ['0-5', '0-5', '6-10', '6-10', '11+']);
  assert.equal(predictionPoints('6-10', 8), 10);
  assert.equal(predictionPoints('6-10', 2), 3);
  assert.equal(predictionPoints('0-5', 14), 0);
  assert.equal(oversText(13), '2.1');
});

test('scorecard matches the engine after every ball; extras are not legal balls', () => {
  const seen = [];
  for (const { ball } of game()) {
    seen.push(ball);
    const c = scorecard(seen).innings.at(-1);
    assert.deepEqual([c.runs, c.wickets, c.legalBalls], [ball.score.runs, ball.score.wickets, ball.score.legalBalls]);
    if (['wide', 'noball'].includes(ball.extraType)) assert.equal(ball.legal, false);
    const batRuns = c.batting.reduce((n, p) => n + p.runs, 0);
    assert.equal(batRuns + c.extras, c.runs);
  }
  assert.equal(scorecard(seen).innings.length, 2);
});

test('simulator is JSON-resumable and loops to a new game', () => {
  let a = newGame(1), b = newGame(1);
  for (let i = 0; i < 700; i++) {
    const x = nextBall(a), y = nextBall(JSON.parse(JSON.stringify(b)));
    assert.deepEqual(x.ball, y.ball); a = x.state; b = y.state;
  }
  assert.ok(a.cycle >= 2);
});

test('prediction window', () => {
  assert.deepEqual(openWindow({ cycle: 1, innings: 1, over: 3 }, false), { cycle: 1, innings: 1, over: 4 });
  assert.deepEqual(openWindow({ cycle: 1, innings: 1, over: 20 }, false), { cycle: 1, innings: 2, over: 1 });
  assert.deepEqual(openWindow({ cycle: 1, innings: 2, over: 5 }, true), { cycle: 2, innings: 1, over: 1 });
});

test('moderation catches disguised abuse without blocking normal cricket talk', () => {
  for (const t of ['you chutiya', 'f u c k this', 'sh1t umpire', 'fuuuuck', 'kill yourself', 'B.S.D.K']) assert.ok(ruleAbusive(t), t);
  for (const t of ['What a shot!', 'Scunthorpe fans here', 'class batting by Kabir', 'we need 12 off 6', 'Dhoni is a legend 7', 'that pitch is a shirt']) assert.ok(!ruleAbusive(t), t);
});

test('commentary guardrail rejects invented facts', () => {
  const b = game(1)[0].ball;
  const dot = { ...b, runs: 0, totalRuns: 0, extras: 0, wicket: null };
  assert.ok(isGrounded(templateLine(dot), dot));
  for (const line of ['He brings up his fifty!', 'A huge SIX over midwicket', 'OUT! Gone!', 'That is 87 for him', 'Karthik Raman looks on']) assert.ok(!isGrounded(line, dot), line);
});

test('ask answers from data and refuses the rest', async () => {
  const balls = game(60).map((r) => r.ball);
  const card = scorecard(balls);
  const best = Math.max(...card.innings[0].batting.map((p) => p.runs));
  const top = await askMatch('Who is the top scorer?', balls, off);
  assert.ok(top.answer.includes(`(${best} off`));
  for (const q of ['Who will win?', "What is Kabir's career average?", 'How many runs did Kabir score against Naveen?', 'What did I eat?']) {
    assert.equal((await askMatch(q, balls, off)).answer, REFUSAL, q);
  }
});

test('a model that tries to answer with its own numbers is ignored', async () => {
  const lying = { enabled: true, complete: async () => '{"intent":"unsupported","answer":"He scored 999"}' };
  assert.equal((await askMatch('tell me something amazing', game(30).map((r) => r.ball), lying)).answer, REFUSAL);
});
