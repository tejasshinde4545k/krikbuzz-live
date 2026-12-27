# Krikbuzz Live

Real-time T20 match centre: live scoreboard, ball-by-ball feed, over predictions, leaderboard, moderated fan chat and "Ask the match". Teams and players are fictional.

## Run it
```bash
npm ci && npm run build
ADMIN_PASSWORD=change-me npm start      # http://localhost:3000
npm test                                # unit + contract tests
npm run loadtest -- http://localhost:3000 50 30
```
Node 20+. No database or API key needed locally. See `.env.example`.

Two instances: `JWT_SECRET=... ADMIN_PASSWORD=... docker compose up --build`, then
`npm run loadtest -- http://localhost:3001 50 30 http://localhost:3002`.

## Put it on a live link (Render + Supabase)
1. Push this folder to a GitHub repo.
2. Supabase: create a project (Singapore/Mumbai). Copy the **session pooler** connection string (the direct one is IPv6 only). Download its SSL CA certificate.
3. Get a Gemini key from Google AI Studio.
4. Render: New > Blueprint > your repo. Set `DATABASE_URL`, `DATABASE_CA` (certificate text), `ADMIN_PASSWORD`, `GEMINI_API_KEY`.
5. Free Render services sleep after 15 minutes without traffic. Point an uptime monitor at `/api/health` every 10 minutes.
6. Verify: `npm run loadtest -- https://krikbuzz-live-rwhd.onrender.com 50 60`.

Neon also works, but its free compute allowance is smaller than a month of an always-running match.
Run one instance, or set `REDIS_URL` for more.

## API
Auth is `Authorization: Bearer <token>`. `:id` is `demo`.

| Method and path | Auth | Notes |
|---|---|---|
| GET /api/health | | `{status:"ok"}` |
| POST /api/auth/signup, /login | | `{token,user}`; signup always creates a fan |
| GET /api/auth/me | user | |
| GET /api/matches, /:id | | includes `lastSeq`, `openPrediction` |
| GET /api/matches/:id/balls?since=N | | every retained ball with seq > N |
| GET /api/matches/:id/state | | current game snapshot |
| POST /api/matches/:id/predictions | user | `{innings,over,bucket}`; 409 if locked or duplicate |
| GET /api/matches/:id/predictions/me | user | |
| GET /api/matches/:id/leaderboard | | |
| GET, POST /api/matches/:id/chat | POST: user | 422 blocked, 429 over 5 per 10 s |
| POST /api/matches/:id/ask | user | `{answer,answerable,intent}` |
| POST /api/matches/:id/simulate | admin | `{balls?:1-36, force?:"wicket"}` |
| GET /api/push/key, POST /api/push/subscribe | POST: user | wicket alerts |
| WS /ws?matchId=demo&since=N | | omit `since` for live only |

WebSocket message types: `ball`, `commentary`, `chat`, `leaderboard`, `summary`, `replayed`.

## Rules chosen where the brief was silent
- Overs and innings are 1-based. Only the next unstarted over is open.
- "Next one" (3 points) means a neighbouring bucket.
- If an innings ends before an over is complete, its predictions are void.
- The demo loops; `seq` never resets. The last 50 games are kept.
- A ball is sent before its commentary; the line follows as a `commentary` message.
- If the moderation model is slow or out of quota, the word filter alone decides.
- Without an LLM key, commentary and summaries are templates built from ball data.
