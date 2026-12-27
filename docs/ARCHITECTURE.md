# Architecture

```
simulator tick -> [tx: lock match row, insert ball, move prediction window, score over] -> publish
publish -> memory or Redis -> each instance's WebSocket hub -> fans
                 after publish, never blocking: commentary, leaderboard, summary, push
```
The database is the only source of truth, so instances are stateless and any can take over the simulator (Redis lease).

## How a reconnecting fan gets missed balls
The client remembers its highest `seq` and reconnects with `since=seq`. The hub adds the socket to the room first and buffers live balls, reads `seq > since` from the database in pages, sends them, then flushes the buffer skipping anything already sent. If a later ball ever arrives with a jump in `seq` (lost Redis message), the same routine fills the gap. The client also ignores duplicates.

## How the AI is stopped from inventing stats
- **Ask:** the model only chooses an intent from a fixed list. Code computes the number and writes the sentence. Anything else is refused.
- **Commentary:** the model sees one ball's facts. A line with an unsupported number, player, wicket, boundary or milestone word is replaced by a template.
- **Summary:** highlights are computed; a model paragraph containing an unknown number is discarded.

Limits: the model can still pick the wrong intent (a true fact that answers a different question), and the commentary filter cannot catch every invented description such as shot direction.

## What breaks first at 100,000 fans
1. **Chat fan-out.** Every message goes to every fan: 100 messages/s x 100k fans is 10 million sends/s. Fix: split into rooms, batch every 250 ms, sample when busy.
2. **Connections per process.** One Node event loop realistically holds tens of thousands of sockets. Run about 10 hub instances behind a load balancer with Redis, simulator separate.
3. **Reconnect storms.** A network blip makes everyone replay from Postgres. Fix: keep a ring buffer of recent balls in each hub and add jitter to client retries.
4. **Egress.** About 600 B per ball x 100k is 60 MB per delivery. Fix: compact payloads, edge fan-out.
5. **Leaderboard and over scoring.** Rows are updated one at a time inside the ball transaction, which would delay the ball. Fix: one set-based update in a worker, cached standings.

The per-second snapshot cache already covers the page-load spike.

These are estimates; the system has only been load-tested with 50 clients.

## Security notes
scrypt password hashes; role read from the database on every request; parameterised SQL; atomic prediction lock; per-user rate limits; push endpoints restricted to browser push services. Tokens live in localStorage, and logout does not revoke them before their 7-day expiry.
