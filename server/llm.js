// Minimal LLM client (Gemini or any OpenAI-compatible API) with a shared per-minute budget.
export function createLlm(cfg) {
  const calls = [];
  let pausedUntil = 0;
  const used = () => { while (calls.length && Date.now() - calls[0] > 60000) calls.shift(); return calls.length; };
  return {
    enabled: Boolean(cfg.key && cfg.base),
    /** share: fraction of the minute budget this caller may consume, so commentary can't starve moderation. */
    available(share = 1) { return this.enabled && Date.now() > pausedUntil && used() < Math.max(1, Math.floor(cfg.rpm * share)); },
    async complete(system, user, { share = 1, timeoutMs = 4000 } = {}) {
      if (!this.available(share)) return null;
      calls.push(Date.now());
      const gemini = cfg.provider === 'gemini';
      try {
        const res = await fetch(gemini ? `${cfg.base}/models/${cfg.model}:generateContent` : `${cfg.base}/chat/completions`, {
          method: 'POST',
          signal: AbortSignal.timeout(timeoutMs),
          headers: { 'content-type': 'application/json', ...(gemini ? { 'x-goog-api-key': cfg.key } : { authorization: `Bearer ${cfg.key}` }) },
          body: JSON.stringify(gemini
            ? { systemInstruction: { parts: [{ text: system }] }, contents: [{ role: 'user', parts: [{ text: user }] }], generationConfig: { maxOutputTokens: 1500 } }
            : { model: cfg.model, max_tokens: 1500, messages: [{ role: 'system', content: system }, { role: 'user', content: user }] }),
        });
        if (res.status === 429) pausedUntil = Date.now() + 30000;
        if (!res.ok) { console.warn('llm', res.status); return null; }
        const j = await res.json();
        const text = gemini ? j.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') : j.choices?.[0]?.message?.content;
        return text?.trim() || null;
      } catch (e) { console.warn('llm', e.name); return null; }
    },
  };
}
export function parseJson(text) {
  const m = text?.match(/[[{][\s\S]*[\]}]/);
  try { return m ? JSON.parse(m[0]) : null; } catch { return null; }
}
