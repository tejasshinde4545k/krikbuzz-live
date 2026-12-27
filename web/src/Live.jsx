import { oversText } from '../../shared/cricket.js';

const mark = (b) => (b.wicket ? 'W' : b.extraType === 'wide' ? `${b.totalRuns}wd` : b.extraType === 'noball' ? `${b.totalRuns}nb` : b.extraType === 'bye' ? `${b.extras}b` : b.extraType === 'legbye' ? `${b.extras}lb` : String(b.runs));
const tone = (b) => (b.wicket ? 'w' : b.runs >= 4 ? 'big' : '');
const at = (b) => oversText((b.over - 1) * 6 + b.ball - 1).replace(/\.(\d)$/, (_, n) => `.${Number(n) + 1}`);

export function Scoreboard({ card, balls, loading }) {
  if (loading) return <section className="score skeleton" aria-busy="true">Loading the match…</section>;
  const now = card.innings.at(-1);
  if (!now) return <section className="score">Waiting for the first ball…</section>;
  const last = balls.at(-1);
  const crease = now.batting.filter((p) => p.name === last.batter || p.name === last.nonStriker).filter((p) => !p.out);
  const bowler = now.bowling.find((p) => p.name === last.bowler);
  return (
    <section className="score" aria-label="Live score">
      <p className="team">{now.battingTeam} <small>v {now.bowlingTeam}</small></p>
      <p className="runs"><strong>{now.runs}/{now.wickets}</strong> <span>({now.overs} ov)</span> <span className="rr">RR {now.runRate.toFixed(2)}</span></p>
      <p className="sub">{card.chase
        ? card.chase.need === 0 ? `${now.battingTeam} have won` : card.chase.ballsLeft === 0 || now.wickets === 10 ? `${now.bowlingTeam} ${card.chase.need === 1 ? 'tie the match' : 'have won'}` : `Need ${card.chase.need} off ${card.chase.ballsLeft} · RRR ${card.chase.requiredRate.toFixed(2)}`
        : 'First innings'}</p>
      <p className="sub">{crease.map((p) => `${p.name} ${p.runs} (${p.balls})`).join(' · ')}</p>
      {bowler && <p className="sub">{bowler.name} {bowler.wickets}/{bowler.runs} ({bowler.overs})</p>}
      <ol className="over" aria-label="This over">
        {balls.filter((b) => b.innings === last.innings && b.over === last.over).map((b) => <li key={b.seq} className={tone(b)}>{mark(b)}</li>)}
      </ol>
      <p className="sr" aria-live="polite">{last.wicket ? `Wicket. ${last.wicket.player} out. ` : ''}{now.runs} for {now.wickets} after {now.overs} overs</p>
    </section>
  );
}

export function Feed({ balls, summaries, loading }) {
  if (loading && !balls.length) return <p className="empty">Loading ball-by-ball…</p>;
  if (!balls.length) return <p className="empty">No balls yet. The first delivery is moments away.</p>;
  return (
    <>
      {summaries.map((s) => (
        <article className="summary" key={`${s.cycle}-${s.innings}`}>
          <h2>Innings {s.innings} summary</h2><p>{s.text}</p><ul>{s.highlights.map((h) => <li key={h}>{h}</li>)}</ul>
        </article>
      ))}
      <ol className="feed">
        {balls.slice(-60).reverse().map((b) => (
          <li key={b.seq}>
            <span className={`chip ${tone(b)}`}>{mark(b)}</span>
            <div><small>{b.innings === 1 ? '1st' : '2nd'} inns · {at(b)} · {b.score.runs}/{b.score.wickets}</small>
              <p>{b.commentary ?? `${b.bowler} to ${b.batter}…`}</p></div>
          </li>
        ))}
      </ol>
    </>
  );
}

export function Card({ card }) {
  if (!card.innings.length) return <p className="empty">The scorecard appears after the first ball.</p>;
  return card.innings.map((c, i) => (
    <section key={i} className="card">
      <h2>{c.battingTeam} {c.runs}/{c.wickets} ({c.overs})</h2>
      <table><caption className="sr">Batting</caption><thead><tr><th scope="col">Batter</th><th scope="col">R</th><th scope="col">B</th><th scope="col">4s</th><th scope="col">6s</th><th scope="col">SR</th></tr></thead>
        <tbody>{c.batting.map((p) => <tr key={p.name}><th scope="row">{p.name}<small>{p.out ?? 'not out'}</small></th><td>{p.runs}</td><td>{p.balls}</td><td>{p.fours}</td><td>{p.sixes}</td><td>{p.strikeRate.toFixed(0)}</td></tr>)}</tbody></table>
      <p className="extras">Extras {c.extras}</p>
      <table><caption className="sr">Bowling</caption><thead><tr><th scope="col">Bowler</th><th scope="col">O</th><th scope="col">R</th><th scope="col">W</th><th scope="col">Econ</th></tr></thead>
        <tbody>{c.bowling.map((p) => <tr key={p.name}><th scope="row">{p.name}</th><td>{p.overs}</td><td>{p.runs}</td><td>{p.wickets}</td><td>{p.economy.toFixed(1)}</td></tr>)}</tbody></table>
    </section>
  ));
}
