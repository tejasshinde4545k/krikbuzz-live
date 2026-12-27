import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { createApp } from '../server/app.js';
import { loadConfig } from '../server/config.js';
import { prune } from '../server/match.js';

const RUN = Date.now();
let app, base, ws0;
const call = async (path, { token, body, method = body ? 'POST' : 'GET' } = {}) => {
  const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) }, body: body && JSON.stringify(body) });
  return { status: r.status, body: await r.json() };
};
const signup = async (name, extra) => (await call('/api/auth/signup', { body: { email: `${name}-${RUN}@t.in`, password: 'secret123', name, ...extra } })).body;
const login = async (email, password) => (await call('/api/auth/login', { body: { email, password } })).body;
const collect = (since, n) => new Promise((resolve, reject) => {
  const ws = new WebSocket(`${ws0}?matchId=demo&since=${since}`), seqs = [];
  const timer = setTimeout(() => reject(new Error(`got ${seqs.length}/${n}`)), 8000);
  ws.on('message', (d) => { const m = JSON.parse(d); if (m.type === 'ball') seqs.push(m.seq); if (seqs.length === n) { clearTimeout(timer); ws.close(); resolve(seqs); } });
});

before(async () => {
  app = await createApp(loadConfig({ dataDir: 'memory://', databaseUrl: process.env.TEST_DATABASE_URL || '', redisUrl: '', adminEmail: 'admin@t.in', adminPassword: 'adminpass1', llm: { rpm: 10 } }));
  await new Promise((r) => app.server.listen(0, r));
  base = `http://127.0.0.1:${app.server.address().port}`;
  ws0 = base.replace('http', 'ws') + '/ws';
});
after(() => app.close());

test('health and matches', async () => {
  assert.deepEqual((await call('/api/health')).body, { status: 'ok' });
  assert.equal((await call('/api/matches')).body.matches[0].id, 'demo');
});

test('auth and roles', async () => {
  const u = await signup('asha', { role: 'admin' });
  assert.ok(u.token);
  assert.equal(u.user.role, 'fan');
  assert.equal(u.user.password_hash, undefined);
  assert.equal((await call('/api/auth/login', { body: { email: `asha-${RUN}@t.in`, password: 'nope' } })).status, 401);
  assert.equal((await call('/api/matches/demo/simulate', { body: {} })).status, 401);
  assert.equal((await call('/api/matches/demo/simulate', { body: {}, token: u.token })).status, 403);
  assert.equal((await call('/api/matches/demo/chat', { body: { text: 'hi' }, token: 'forged' })).status, 401);
  const a = await login('admin@t.in', 'adminpass1');
  assert.equal((await call('/api/matches/demo/simulate', { body: {}, token: a.token })).status, 200);
});

test('balls since, live fan-out to 50 clients, and replay without gaps', async () => {
  const start = (await call('/api/matches')).body.matches[0].lastSeq;
  const clients = Array.from({ length: 50 }, () => collect(start, 10));
  for (let i = 0; i < 10; i++) await app.deliver('demo');
  for (const seqs of await Promise.all(clients)) assert.deepEqual(seqs, Array.from({ length: 10 }, (_, i) => start + i + 1));
  const { balls } = (await call(`/api/matches/demo/balls?since=${start + 4}`)).body;
  assert.equal(balls.length, 6);
  assert.equal(balls[0].seq, start + 5);
  // reconnect while balls are still being bowled
  const replay = collect(start, 30);
  for (let i = 0; i < 20; i++) await app.deliver('demo');
  assert.deepEqual(await replay, Array.from({ length: 30 }, (_, i) => start + i + 1));
});

test('predictions: one per over, locked once started, scored after', async () => {
  const u = await signup('pred');
  const open = async () => (await call('/api/matches')).body.matches[0].openPrediction;
  const w = await open();
  const body = { innings: w.innings, over: w.over, bucket: '6-10' };
  assert.equal((await call('/api/matches/demo/predictions', { body, token: u.token })).status, 201);
  assert.equal((await call('/api/matches/demo/predictions', { body: { ...body, bucket: '11+' }, token: u.token })).status, 409);
  assert.equal((await call('/api/matches/demo/predictions', { body: { ...body, bucket: '7' }, token: u.token })).status, 400);
  let ball;
  do ball = await app.deliver('demo'); while (!(ball.over === w.over && ball.innings === w.innings));
  const late = await signup('late');
  assert.equal((await call('/api/matches/demo/predictions', { body, token: late.token })).status, 409);
  while (!(ball.over === w.over && ball.legal && ball.score.legalBalls % 6 === 0)) ball = await app.deliver('demo');
  const { predictions } = (await call('/api/matches/demo/predictions/me', { token: u.token })).body;
  assert.equal(predictions[0].status, 'scored');
  assert.ok([10, 3, 0].includes(predictions[0].points));
  const row = (await call('/api/matches/demo/leaderboard')).body.leaderboard.find((r) => r.userId === u.user.id);
  assert.equal(row.points, predictions[0].points);
});

test('chat: delivered, moderated (422) and rate limited (429)', async () => {
  const u = await signup('chatty');
  const say = (text) => call('/api/matches/demo/chat', { body: { text }, token: u.token });
  assert.equal((await say('what a game')).status, 201);
  assert.equal((await say('you chutiya')).status, 422);
  for (let i = 0; i < 3; i++) assert.equal((await say(`go ${i}`)).status, 201);
  assert.equal((await say('one too many')).status, 429);
});

test('ask', async () => {
  const u = await signup('asker');
  const r = await call('/api/matches/demo/ask', { body: { question: 'who is the top scorer?' }, token: u.token });
  assert.match(r.body.answer, /top scorer/);
});

test('push subscriptions cannot point at internal hosts', async () => {
  const u = await signup('pusher');
  const r = await call('/api/push/subscribe', { body: { subscription: { endpoint: 'https://169.254.169.254/x', keys: { p256dh: 'a', auth: 'b' } } }, token: u.token });
  assert.equal(r.status, 400);
});

test('retention drops old games but keeps the leaderboard', async () => {
  const before = (await call('/api/matches/demo/leaderboard')).body.leaderboard.length;
  await prune(app.db, 'demo', 100, 50);
  assert.equal((await call('/api/matches/demo/balls?since=0')).body.balls.length, 0);
  assert.equal((await call('/api/matches/demo/leaderboard')).body.leaderboard.length, before);
});

test('login rate limit caps attempts by email across all IPs', async () => {
  const email = `spray-${RUN}@t.in`;
  for (let i = 0; i < 20; i++) {
    const r = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': `10.0.0.${i + 1}` },
      body: JSON.stringify({ email, password: 'wrong' }),
    });
    assert.equal(r.status, 401);
  }
  const blocked = await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.0.0.99' },
    body: JSON.stringify({ email, password: 'wrong' }),
  });
  assert.equal(blocked.status, 429);
});

test('global cap limits Ask and chat moderation AI calls', async () => {
  const { createServer } = await import('node:http');
  let aiCalls = 0;
  const mockLlm = createServer((req, res) => {
    aiCalls++;
    req.resume();
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"intent":"score","abusive":true}' }] } }] }));
  });
  await new Promise((r) => mockLlm.listen(0, r));
  const aiApp = await createApp(loadConfig({
    dataDir: 'memory://',
    databaseUrl: process.env.TEST_DATABASE_URL || '',
    redisUrl: '',
    llm: { key: 'test-key', provider: 'gemini', base: `http://127.0.0.1:${mockLlm.address().port}`, model: 'test', rpm: 2 },
  }));
  await new Promise((r) => aiApp.server.listen(0, r));
  const aiBase = `http://127.0.0.1:${aiApp.server.address().port}`;
  try {
    const post = (path, body, token) => fetch(aiBase + path, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) },
      body: JSON.stringify(body),
    });
    const u1 = await (await post('/api/auth/signup', { email: `ai1-${RUN}@t.in`, password: 'secret123', name: 'AI1' })).json();
    const u2 = await (await post('/api/auth/signup', { email: `ai2-${RUN}@t.in`, password: 'secret123', name: 'AI2' })).json();
    // Ask uses share 0.9 -> floor(2 * 0.9) = 1 call allowed
    await post('/api/matches/demo/ask', { question: 'how many wickets fell?' }, u1.token);
    await post('/api/matches/demo/ask', { question: 'how many wickets fell?' }, u2.token);
    assert.equal(aiCalls, 1);
    // Moderation uses share 1.0 -> 1 more call allowed globally (total 2), then capped
    assert.equal((await post('/api/matches/demo/chat', { text: 'mean comment' }, u1.token)).status, 422);
    assert.equal((await post('/api/matches/demo/chat', { text: 'another mean comment' }, u2.token)).status, 201);
    assert.equal(aiCalls, 2);
  } finally {
    await aiApp.close();
    await new Promise((r) => mockLlm.close(r));
  }
});
