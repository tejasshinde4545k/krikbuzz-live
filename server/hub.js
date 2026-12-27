// WebSocket fan-out with gap-free replay.
// A joining client is put in the room FIRST (live balls are buffered), then missed balls are read from
// the database, then the buffer is flushed, skipping anything already sent. Nothing can fall between.
import { WebSocketServer } from 'ws';

const MAX_BUFFERED = 1_000_000; // drop clients that cannot keep up; they reconnect and replay
const PAGE = 500;

export function createHub({ server, bus, readBalls, matchExists }) {
  const rooms = new Map();
  const wss = new WebSocketServer({ noServer: true, maxPayload: 1024 });

  const send = (c, raw) => {
    if (c.ws.readyState !== 1) return;
    if (c.ws.bufferedAmount > MAX_BUFFERED) return c.ws.terminate();
    c.ws.send(raw);
  };
  const sendBall = (c, msg, raw) => { c.last = msg.seq; send(c, raw ?? JSON.stringify(msg)); };
  const flushed = (ws) => new Promise((res) => (ws.readyState === 1 ? ws.send('{"type":"replayed"}', res) : res()));

  async function catchUp(c) {
    c.live = false;
    try {
      for (;;) {
        const page = await readBalls(c.matchId, c.last, PAGE);
        page.forEach((b) => sendBall(c, b));
        if (page.length < PAGE || c.ws.readyState !== 1) break;
        await flushed(c.ws); // back-pressure for long replays
      }
      const queued = c.queue.sort((a, b) => a.seq - b.seq);
      c.queue = [];
      for (const m of queued) if (m.seq > c.last) sendBall(c, m);
      c.live = true;
    } catch (e) { console.error('replay', e.message); c.ws.close(1011); }
  }

  bus.subscribe(({ matchId, msg }) => {
    const room = rooms.get(matchId);
    if (!room) return;
    const raw = JSON.stringify(msg); // serialise once for all fans
    for (const c of room) {
      if (msg.type !== 'ball') send(c, raw);
      else if (!c.live) c.queue.push(msg);
      else if (c.last === null || msg.seq === c.last + 1) sendBall(c, msg, raw);
      else if (msg.seq > c.last) { c.queue.push(msg); catchUp(c); } // lost a pub/sub message
    }
  });

  server.on('upgrade', async (req, socket, head) => {
    socket.on('error', () => {});
    const url = new URL(req.url, 'http://x');
    const matchId = url.searchParams.get('matchId');
    const since = url.searchParams.get('since');
    const bad = url.pathname !== '/ws' || !matchId || (since !== null && !/^\d{1,9}$/.test(since));
    if (bad || !(await matchExists(matchId).catch(() => false))) return socket.destroy();
    wss.handleUpgrade(req, socket, head, (ws) => {
      const c = { ws, matchId, last: since === null ? null : Number(since), live: since === null, queue: [], alive: true };
      if (!rooms.has(matchId)) rooms.set(matchId, new Set());
      rooms.get(matchId).add(c);
      ws.on('pong', () => (c.alive = true));
      ws.on('error', () => {});
      ws.on('close', () => rooms.get(matchId)?.delete(c));
      if (since !== null) catchUp(c);
    });
  });

  const heartbeat = setInterval(() => {
    for (const room of rooms.values()) for (const c of room) {
      if (!c.alive) { c.ws.terminate(); continue; }
      c.alive = false;
      if (c.ws.readyState === 1) c.ws.ping();
    }
  }, 30000);

  return { close() { clearInterval(heartbeat); wss.clients.forEach((ws) => ws.terminate()); wss.close(); } };
}
