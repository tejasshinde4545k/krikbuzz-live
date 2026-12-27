// End-of-innings summary. Highlights are computed; the model may only reword the headline.
import { inningsCard } from '../shared/cricket.js';

export function buildSummary(balls) {
  const c = inningsCard(balls);
  const bat = [...c.batting].sort((a, b) => b.runs - a.runs || a.balls - b.balls)[0];
  const bowl = [...c.bowling].sort((a, b) => b.wickets - a.wickets || a.runs - b.runs)[0];
  const over = [...c.overRuns].sort((a, b) => b.runs - a.runs)[0];
  return {
    headline: `${c.battingTeam} finish on ${c.runs}/${c.wickets} in ${c.overs} overs.`,
    highlights: [
      `${bat.name} top-scored with ${bat.runs} off ${bat.balls}.`,
      `${bowl.name} returned ${bowl.wickets}/${bowl.runs} in ${bowl.overs} overs.`,
      `Over ${over.over} was the biggest, worth ${over.runs} runs.`,
    ],
  };
}

export async function writeSummary(balls, llm) {
  const s = buildSummary(balls);
  const text = llm.enabled && await llm.complete(
    'Write a 2 sentence cricket innings summary using ONLY the facts given. Do not add any number, name or event. Plain text.',
    JSON.stringify(s), { share: 0.9, timeoutMs: 8000 });
  const known = new Set(JSON.stringify(s).match(/\d+/g));
  const ok = text && text.length < 400 && (text.match(/\d+/g) ?? []).every((n) => known.has(n));
  return { ...s, text: ok ? text : s.headline, source: ok ? 'ai' : 'template' };
}
