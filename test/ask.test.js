import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newGame, nextBall } from '../server/simulator.js';
import { askMatch } from '../server/ask.js';

test('everyday questions are answered without a model, predictions are still refused', async () => {
  let state = newGame(1);
  const balls = [];
  for (let i = 0; i < 200; i++) { const r = nextBall(state); state = r.state; balls.push(r.ball); }
  for (const q of ['what is current match', 'current match score', 'who is playing', 'which teams are playing', 'what is happening in the match', 'match summary',
    'who is winning', "how's the match going?", 'how many runs', 'how many wickets', 'how many overs', 'current over', 'what happened on last ball',
    'who is the bowler', 'what is the partnership', 'best economy', 'who hit the most sixes', 'most fours', 'tell me about current match']) {
    const r = await askMatch(q, balls, { enabled: false });
    assert.ok(r.answerable, q);
    assert.doesNotMatch(r.answer, /undefined|NaN|Infinity/, q);
  }
  for (const q of ['who will win', 'who is winning the world cup', 'what is the partnership of Kabir against Naveen']) {
    assert.equal((await askMatch(q, balls, { enabled: false })).answerable, false, q);
  }
});
