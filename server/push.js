import * as webpush from 'web-push';

// Only real browser push services: stops the server being used to POST to arbitrary URLs.
const HOSTS = /(^|\.)(fcm\.googleapis\.com|push\.services\.mozilla\.com|notify\.windows\.com|push\.apple\.com)$/;
export function validSubscription(s) {
  try {
    const u = new URL(s.endpoint);
    return u.protocol === 'https:' && HOSTS.test(u.hostname) && typeof s.keys?.p256dh === 'string' && typeof s.keys?.auth === 'string';
  } catch { return false; }
}

export async function createPush({ db, minGapMs }) {
  let [row] = await db.query("SELECT value FROM kv WHERE key='vapid'");
  if (!row) {
    await db.query("INSERT INTO kv VALUES('vapid',$1) ON CONFLICT DO NOTHING", [JSON.stringify(webpush.generateVAPIDKeys())]);
    [row] = await db.query("SELECT value FROM kv WHERE key='vapid'");
  }
  const keys = JSON.parse(row.value);
  webpush.setVapidDetails('mailto:admin@krikbuzz.local', keys.publicKey, keys.privateKey);
  let lastSent = 0;
  return {
    publicKey: keys.publicKey,
    async wicket(ball) {
      if (Date.now() - lastSent < minGapMs) return; // a looping demo takes many wickets
      lastSent = Date.now();
      const payload = JSON.stringify({ title: `WICKET! ${ball.battingTeam} ${ball.score.runs}/${ball.score.wickets}`, body: `${ball.wicket.player} ${ball.wicket.type}, bowler ${ball.bowler}` });
      const subs = await db.query('SELECT endpoint, sub FROM push_subs WHERE match_id=$1', [ball.matchId]);
      for (let i = 0; i < subs.length; i += 50) {
        await Promise.all(subs.slice(i, i + 50).map((s) => webpush.sendNotification(s.sub, payload, { TTL: 60, timeout: 5000 }).catch(async (e) => {
          if (e.statusCode === 404 || e.statusCode === 410) await db.query('DELETE FROM push_subs WHERE endpoint=$1', [s.endpoint]);
        })));
      }
    },
  };
}
