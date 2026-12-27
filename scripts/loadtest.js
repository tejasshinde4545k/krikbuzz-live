// Usage: node scripts/loadtest.js https://your-app.example [clients=50] [seconds=30] [second-url]
// Latency = arrival time minus the ball's server timestamp (needs roughly synced clocks),
// and spread = gap between the first and last client receiving the same ball (clock independent).
import WebSocket from 'ws';

const [url = 'http://localhost:3000', n = '50', secs = '30', url2] = process.argv.slice(2);
const seen = new Map(), clients = [];
for (let i = 0; i < Number(n); i++) {
  const host = url2 && i % 2 ? url2 : url;
  const c = { seqs: [] };
  c.ws = new WebSocket(`${host.replace(/^http/, 'ws')}/ws?matchId=demo`);
  c.ws.on('message', (d) => {
    const m = JSON.parse(d);
    if (m.type !== 'ball') return;
    c.seqs.push(m.seq);
    (seen.get(m.seq) ?? seen.set(m.seq, []).get(m.seq)).push({ at: Date.now(), ts: m.ts });
  });
  c.ws.on('error', (e) => { console.error(e.message); process.exit(1); });
  clients.push(c);
}
await new Promise((r) => setTimeout(r, Number(secs) * 1000));
clients.forEach((c) => c.ws.close());

const gaps = clients.filter((c) => c.seqs.some((s, i) => i && s !== c.seqs[i - 1] + 1)).length;
// ignore the edges, where clients were still connecting or closing
const full = [...seen.keys()].sort((a, b) => a - b).slice(1, -1).map((k) => seen.get(k));
const missing = full.filter((v) => v.length !== Number(n)).length;
const lat = full.flat().map((x) => x.at - x.ts).sort((a, b) => a - b);
const spread = Math.max(...full.map((v) => Math.max(...v.map((x) => x.at)) - Math.min(...v.map((x) => x.at))));
console.log({ clients: Number(n), balls: full.length, ballsNotReachingEveryone: missing, clientsWithGaps: gaps, latencyMsP50: lat[lat.length >> 1], latencyMsMax: lat.at(-1), maxSpreadMs: spread });
const ok = full.length && !missing && !gaps && spread < 1000;
console.log(ok ? 'PASS' : 'FAIL');
process.exit(ok ? 0 : 1);
