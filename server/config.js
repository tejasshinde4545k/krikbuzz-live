const env = process.env;
const providers = {
  gemini: { base: 'https://generativelanguage.googleapis.com/v1beta', model: 'gemini-3.5-flash-lite' },
  groq: { base: 'https://api.groq.com/openai/v1', model: 'openai/gpt-oss-20b' },
  openrouter: { base: 'https://openrouter.ai/api/v1', model: 'openrouter/free' },
};
export function loadConfig(over = {}) {
  const provider = env.LLM_PROVIDER || (env.GEMINI_API_KEY ? 'gemini' : env.GROQ_API_KEY ? 'groq' : env.OPENROUTER_API_KEY ? 'openrouter' : '');
  const key = env.LLM_API_KEY || env[`${provider.toUpperCase()}_API_KEY`] || '';
  return {
    port: Number(env.PORT || 3000),
    databaseUrl: env.DATABASE_URL || '',
    dataDir: env.DATA_DIR || '.data/pg',
    redisUrl: env.REDIS_URL || '',
    jwtSecret: env.JWT_SECRET || '',
    adminEmail: (env.ADMIN_EMAIL || 'admin@krikbuzz.local').toLowerCase(),
    adminPassword: env.ADMIN_PASSWORD || '',
    ballMs: Math.min(3000, Number(env.BALL_MS || 2500)),
    retainGames: Math.max(1, Number(env.RETAIN_GAMES || 50)),
    databaseCa: env.DATABASE_CA || '',
    simulator: env.SIMULATOR !== 'off',
    llm: { key, provider, base: env.LLM_BASE_URL || providers[provider]?.base, model: env.LLM_MODEL || providers[provider]?.model, rpm: Number(env.LLM_RPM || 10) },
    pushMinGapMs: Number(env.PUSH_MIN_GAP_MS || 60000),
    ...over,
  };
}
