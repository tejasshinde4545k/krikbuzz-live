// Pub/sub, rate limiting and simulator leadership. In-memory for one instance, Redis for many.
import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';

export async function openBus(redisUrl) {
  if (!redisUrl) {
    const ee = new EventEmitter(), hits = new Map();
    return {
      publish: (m) => ee.emit('m', m),
      subscribe: (fn) => ee.on('m', fn),
      async allow(key, limit, windowMs) {
        const now = Date.now(), recent = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
        const ok = recent.length < limit;
        if (ok) recent.push(now);
        hits.set(key, recent);
        if (hits.size > 50000) hits.clear();
        return ok;
      },
      isLeader: async () => true,
      close: async () => ee.removeAllListeners(),
    };
  }
  const { default: Redis } = await import('ioredis');
  const pub = new Redis(redisUrl), sub = new Redis(redisUrl), id = randomUUID();
  for (const r of [pub, sub]) r.on('error', (e) => console.error('redis', e.message));
  pub.defineCommand('allow', { numberOfKeys: 1, lua: `
    local t = redis.call('TIME'); local now = t[1]*1000 + math.floor(t[2]/1000)
    redis.call('ZREMRANGEBYSCORE', KEYS[1], 0, now - tonumber(ARGV[2]))
    if redis.call('ZCARD', KEYS[1]) >= tonumber(ARGV[1]) then return 0 end
    redis.call('ZADD', KEYS[1], now, ARGV[3]); redis.call('PEXPIRE', KEYS[1], ARGV[2]); return 1` });
  pub.defineCommand('lead', { numberOfKeys: 1, lua: `
    local v = redis.call('GET', KEYS[1])
    if v == false or v == ARGV[1] then redis.call('SET', KEYS[1], ARGV[1], 'PX', ARGV[2]); return 1 end
    return 0` });
  const listeners = [];
  await sub.subscribe('kb:events');
  sub.on('message', (_c, raw) => { const m = JSON.parse(raw); listeners.forEach((fn) => fn(m)); });
  return {
    publish: (m) => pub.publish('kb:events', JSON.stringify(m)).catch((e) => console.error('publish', e.message)),
    subscribe: (fn) => listeners.push(fn),
    allow: async (key, limit, windowMs) => (await pub.allow(`kb:rl:${key}`, limit, windowMs, randomUUID())) === 1,
    isLeader: async () => (await pub.lead('kb:sim:leader', id, 6000)) === 1,
    close: async () => { pub.disconnect(); sub.disconnect(); },
  };
}
