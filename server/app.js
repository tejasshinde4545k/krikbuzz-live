import http from 'node:http';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import express from 'express';
import compression from 'compression';
import { openDb } from './db.js';
import { openBus } from './bus.js';
import { createHub } from './hub.js';
import { createLlm } from './llm.js';
import { createCommentator } from './commentary.js';
import { isAbusive } from './moderation.js';
import { askMatch } from './ask.js';
import { writeSummary } from './summary.js';
import { createPush, validSubscription } from './push.js';
import { bowl, prune, ensureMatch, readBalls, gameBalls, leaderboard } from './match.js';
import { hashPassword, verifyPassword, publicUser, sign, requireAuth } from './auth.js';
import { BUCKETS } from '../shared/cricket.js';

export async function createApp(config) {
  const db = await openDb(config);
  const bus = await openBus(config.redisUrl);
  const llm = createLlm(config.llm);
  const cappedLlm = {
    enabled: llm.enabled,
    available: (share) => llm.available(share),
    async complete(system, user, opts = {}) {
      if (!llm.available(opts.share)) return null;
      const cap = Math.max(1, Math.floor(config.llm.rpm * (opts.share ?? 1)));
      if (!(await bus.allow('ai', cap, 60000))) return null;
      return llm.complete(system, user, opts);
    },
  };
  const commentator = createCommentator({ db, llm, bus, rpm: config.llm.rpm });
  const push = await createPush({ db, minGapMs: config.pushMinGapMs });
  await ensureMatch(db);

  let secret = config.jwtSecret;
  if (!secret) {
    await db.query("INSERT INTO kv VALUES('jwt',$1) ON CONFLICT DO NOTHING", [randomBytes(32).toString('hex')]);
    secret = (await db.query("SELECT value FROM kv WHERE key='jwt'"))[0].value;
  }
  if (config.adminPassword) {
    await db.query(`INSERT INTO users(email,name,password_hash,role) VALUES($1,'Admin',$2,'admin')
      ON CONFLICT(email) DO UPDATE SET password_hash=$2, role='admin'`, [config.adminEmail, await hashPassword(config.adminPassword)]);
  }

  const publish = (matchId, msg) => bus.publish({ matchId, msg });
  const background = (p) => p.catch((e) => console.error('background', e.message));

  /** Bowl one ball. Fans get it first; everything slow happens afterwards. */
  async function deliver(matchId, opts) {
    const { ball, settled, inningsComplete } = await bowl(db, matchId, opts);
    publish(matchId, ball);
    background(commentator.add(ball));
    if (ball.innings === 1 && ball.over === 1 && ball.ball === 1) background(prune(db, matchId, ball.cycle, config.retainGames));
    if (settled) background(leaderboard(db, matchId).then((l) => publish(matchId, { type: 'leaderboard', leaderboard: l })));
    if (ball.wicket) background(push.wicket(ball));
    if (inningsComplete) background((async () => {
      const balls = (await gameBalls(db, matchId, ball.cycle)).filter((b) => b.innings === ball.innings);
      const data = { cycle: ball.cycle, innings: ball.innings, ...(await writeSummary(balls, llm)) };
      await db.query('INSERT INTO summaries VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING', [matchId, ball.cycle, ball.innings, data]);
      publish(matchId, { type: 'summary', ...data });
    })());
    return ball;
  }

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(compression(), express.json({ limit: '10kb' }));
  app.use((req, res, next) => {
    res.set({
      'x-content-type-options': 'nosniff',
      'x-frame-options': 'DENY',
      'referrer-policy': 'no-referrer',
      'content-security-policy': "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self' ws: wss:; worker-src 'self'; manifest-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'",
    });
    if (req.path.startsWith('/api')) res.set({ 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, content-type', 'access-control-allow-methods': 'GET,POST,OPTIONS' });
    if (req.method === 'OPTIONS') return res.sendStatus(204);
    next();
  });

  const auth = requireAuth(db, secret);
  const admin = requireAuth(db, secret, 'admin');
  const fail = (res, status, error) => res.status(status).json({ error });
  const limit = (name, max, ms, by = (req) => req.user.id) => async (req, res, next) =>
    (await bus.allow(`${name}:${by(req)}`, max, ms)) ? next() : fail(res, 429, 'Slow down a little and try again shortly');
  const str = (v, max) => (typeof v === 'string' && v.trim() && v.trim().length <= max ? v.trim() : null);

  app.get('/api/health', (_req, res) => res.json({ status: 'ok' }));

  app.post('/api/auth/signup', limit('signup', 60, 60000, (r) => r.ip), async (req, res) => {
    const email = str(req.body?.email, 200)?.toLowerCase(), name = str(req.body?.name, 40), password = req.body?.password;
    if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return fail(res, 400, 'Enter a valid email');
    if (typeof password !== 'string' || password.length < 6 || password.length > 200) return fail(res, 400, 'Password must be at least 6 characters');
    if (!name) return fail(res, 400, 'Enter a name (up to 40 characters)');
    if (await isAbusive(name, { enabled: false })) return fail(res, 422, 'Choose a different name');
    // role is never taken from the request
    const [user] = await db.query('INSERT INTO users(email,name,password_hash) VALUES($1,$2,$3) ON CONFLICT(email) DO NOTHING RETURNING *', [email, name, await hashPassword(password)]);
    if (!user) return fail(res, 409, 'That email is already registered');
    res.status(201).json({ token: sign(user, secret), user: publicUser(user) });
  });

  app.post('/api/auth/login',
    limit('login', 30, 60000, (r) => `${r.ip}:${String(r.body?.email).toLowerCase()}`),
    limit('login-email', 20, 60000, (r) => str(r.body?.email, 200)?.toLowerCase() ?? ''),
    async (req, res) => {
    const email = str(req.body?.email, 200)?.toLowerCase(), password = req.body?.password;
    const [user] = email ? await db.query('SELECT * FROM users WHERE email=$1', [email]) : [];
    if (!user || typeof password !== 'string' || !(await verifyPassword(password, user.password_hash))) return fail(res, 401, 'Wrong email or password');
    res.json({ token: sign(user, secret), user: publicUser(user) });
  });

  app.get('/api/auth/me', auth, (req, res) => res.json({ user: publicUser(req.user) }));

  const matchView = (m) => ({ id: m.id, title: m.title, status: 'live', lastSeq: m.last_seq, game: m.cycle, openPrediction: { cycle: m.open_cycle, innings: m.open_innings, over: m.open_over } });
  app.get('/api/matches', async (_req, res) => res.json({ matches: (await db.query('SELECT * FROM matches ORDER BY id')).map(matchView) }));

  const api = express.Router({ mergeParams: true });
  app.use('/api/matches/:id', async (req, res, next) => {
    const [m] = await db.query('SELECT * FROM matches WHERE id=$1', [req.params.id]);
    if (!m) return fail(res, 404, 'Match not found');
    req.match = m;
    next();
  }, api);

  api.get('/', (req, res) => res.json({ match: matchView(req.match) }));
  api.get('/balls', async (req, res) => {
    const since = req.query.since ?? '0';
    if (!/^\d{1,9}$/.test(since)) return fail(res, 400, 'since must be a non-negative integer');
    res.json({ balls: await readBalls(db, req.match.id, Number(since)) });
  });
  // thousands of fans open the page together when a match starts: share one snapshot per second
  const snapshots = new Map();
  const snapshot = async (match) => {
    const balls = await gameBalls(db, match.id, match.cycle);
    const summaries = (await db.query('SELECT data FROM summaries WHERE match_id=$1 ORDER BY cycle DESC, innings DESC LIMIT 2', [match.id])).map((r) => r.data);
    return { match: { ...matchView(match), lastSeq: balls.at(-1)?.seq ?? match.last_seq }, balls, summaries };
  };
  api.get('/state', async (req, res) => {
    let hit = snapshots.get(req.match.id);
    if (!hit || Date.now() - hit.at > 1000) {
      hit = { at: Date.now(), body: snapshot(req.match) };
      snapshots.set(req.match.id, hit);
      hit.body.catch(() => snapshots.delete(req.match.id));
    }
    res.json(await hit.body);
  });

  api.post('/predictions', auth, limit('predict', 30, 60000), async (req, res) => {
    const { innings, over, bucket } = req.body ?? {};
    if (!Number.isInteger(innings) || !Number.isInteger(over) || !BUCKETS.includes(bucket) || innings < 1 || innings > 2 || over < 1 || over > 20) {
      return fail(res, 400, 'Send innings (1-2), over (1-20) and bucket (0-5, 6-10 or 11+)');
    }
    // the window check and insert are one statement; FOR SHARE makes it wait for an in-flight ball
    const rows = await db.query(`INSERT INTO predictions(match_id,cycle,innings,over_no,user_id,bucket)
      SELECT id,open_cycle,open_innings,open_over,$4,$5 FROM matches WHERE id=$1 AND open_innings=$2 AND open_over=$3 FOR SHARE
      ON CONFLICT DO NOTHING RETURNING *`, [req.match.id, innings, over, req.user.id, bucket]);
    if (rows.length) return res.status(201).json({ prediction: { innings, over, bucket, status: 'open' } });
    const [m] = await db.query('SELECT * FROM matches WHERE id=$1', [req.match.id]);
    if (m.open_innings === innings && m.open_over === over) return fail(res, 409, 'You already predicted this over');
    return res.status(409).json({ error: 'Predictions for that over are locked', open: matchView(m).openPrediction });
  });
  api.get('/predictions/me', auth, async (req, res) => {
    const rows = await db.query('SELECT cycle,innings,over_no AS "over",bucket,status,points,actual_runs AS "actualRuns" FROM predictions WHERE match_id=$1 AND user_id=$2 ORDER BY id DESC LIMIT 20', [req.match.id, req.user.id]);
    res.json({ predictions: rows });
  });
  api.get('/leaderboard', async (req, res) => res.json({ leaderboard: await leaderboard(db, req.match.id) }));

  const chatView = (r) => ({ id: r.id, userId: r.user_id, name: r.name, text: r.text, ts: new Date(r.created_at).getTime() });
  api.get('/chat', async (req, res) => {
    const rows = await db.query('SELECT * FROM chat WHERE match_id=$1 ORDER BY id DESC LIMIT 50', [req.match.id]);
    res.json({ messages: rows.reverse().map(chatView) });
  });
  api.post('/chat', auth, limit('chat', 5, 10000), async (req, res) => {
    const text = str(req.body?.text, 280);
    if (!text) return fail(res, 400, 'Message must be 1-280 characters');
    if (await isAbusive(text, cappedLlm)) return fail(res, 422, 'Message blocked: keep it friendly');
    const [row] = await db.query('INSERT INTO chat(match_id,user_id,name,text) VALUES($1,$2,$3,$4) RETURNING *', [req.match.id, req.user.id, req.user.name, text]);
    const message = chatView(row);
    publish(req.match.id, { type: 'chat', ...message });
    res.status(201).json({ message });
  });

  api.post('/ask', auth, limit('ask', 15, 60000), async (req, res) => {
    const question = str(req.body?.question, 200);
    if (!question) return fail(res, 400, 'Ask a question of up to 200 characters');
    res.json(await askMatch(question, await gameBalls(db, req.match.id, req.match.cycle), cappedLlm));
  });

  api.post('/simulate', admin, async (req, res) => {
    const count = req.body?.balls ?? 1;
    if (!Number.isInteger(count) || count < 1 || count > 36) return fail(res, 400, 'balls must be 1-36');
    const balls = [];
    for (let i = 0; i < count; i++) balls.push(await deliver(req.match.id, { force: req.body?.force === 'wicket' ? 'wicket' : undefined }));
    res.json({ balls });
  });

  app.get('/api/push/key', (_req, res) => res.json({ key: push.publicKey }));
  app.post('/api/push/subscribe', auth, limit('push', 10, 60000), async (req, res) => {
    const sub = req.body?.subscription;
    if (!validSubscription(sub)) return fail(res, 400, 'Invalid push subscription');
    await db.query('INSERT INTO push_subs VALUES($1,$2,$3) ON CONFLICT(endpoint) DO UPDATE SET sub=$3', [sub.endpoint, 'demo', sub]);
    res.status(201).json({ ok: true });
  });

  app.use('/api', (_req, res) => fail(res, 404, 'Not found'));
  const dist = fileURLToPath(new URL('../web/dist', import.meta.url));
  if (existsSync(dist)) {
    app.use(express.static(dist));
    app.use((req, res, next) => (req.method === 'GET' ? res.sendFile(`${dist}/index.html`) : next()));
  }
  app.use((err, _req, res, _next) => {
    if (err.status >= 400 && err.status < 500) return fail(res, err.status, 'Bad request');
    console.error(err);
    fail(res, 500, 'Something went wrong');
  });

  const server = http.createServer(app);
  const hub = createHub({ server, bus, readBalls: (id, since, n) => readBalls(db, id, since, n), matchExists: async (id) => (await db.query('SELECT 1 FROM matches WHERE id=$1', [id])).length > 0 });

  let timer = null, stopped = false;
  function startSimulator() {
    let due = Date.now();
    const tick = async () => {
      try { if (await bus.isLeader()) await deliver('demo'); } catch (e) { console.error('simulator', e.message); }
      if (stopped) return;
      due = Math.max(due + config.ballMs, Date.now() + 200); // steady cadence, no bursts after a stall
      timer = setTimeout(tick, due - Date.now());
    };
    tick();
  }

  return {
    server, db, deliver, startSimulator,
    async close() {
      stopped = true; clearTimeout(timer); commentator.close(); hub.close();
      await new Promise((r) => { server.close(r); server.closeAllConnections(); });
      await new Promise((r) => setTimeout(r, 100));
      await bus.close(); await db.close();
    },
  };
}
