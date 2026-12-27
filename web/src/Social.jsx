import { useEffect, useRef, useState } from 'react';
import { api } from './api.js';
import { BUCKETS } from '../../shared/cricket.js';

const Gate = ({ needLogin, what }) => <p className="empty">Log in to {what}. <button onClick={needLogin}>Log in or sign up</button></p>;

export function Predict({ match, session, call, needLogin }) {
  const [mine, setMine] = useState([]);
  const [board, setBoard] = useState(null);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const open = match.open;

  useEffect(() => { api('/matches/demo/leaderboard').then((d) => setBoard(d.leaderboard)).catch((e) => setMsg(e.message)); }, []);
  useEffect(() => { if (match.leaderboard) setBoard(match.leaderboard); }, [match.leaderboard]);
  useEffect(() => {
    if (!session) return setMine([]);
    call('/matches/demo/predictions/me').then((d) => setMine(d.predictions)).catch(() => {});
  }, [session, open?.over, open?.innings, match.leaderboard]);

  useEffect(() => { setMsg(''); }, [open?.over, open?.innings]);
  const picked = open && mine.find((p) => p.cycle === open.cycle && p.innings === open.innings && p.over === open.over);
  async function pick(bucket) {
    setBusy(true); setMsg('');
    try {
      const { prediction } = await call('/matches/demo/predictions', { innings: open.innings, over: open.over, bucket });
      setMine((m) => [{ ...prediction, cycle: open.cycle }, ...m]);
      setMsg(`Locked in: ${bucket} for over ${open.over}.`);
    } catch (e) { setMsg(e.message); } finally { setBusy(false); }
  }

  return (
    <>
      <section className="card">
        <h2>{open ? `Runs in over ${open.over}, innings ${open.innings}?` : 'Predictions open soon'}</h2>
        {!session ? <Gate needLogin={needLogin} what="predict" /> : open && (
          <div className="buckets" role="group" aria-label="Runs bucket">
            {BUCKETS.map((b) => <button key={b} disabled={busy || Boolean(picked)} aria-pressed={picked?.bucket === b} onClick={() => pick(b)}>{b}</button>)}
          </div>
        )}
        <p role="status">{msg}</p>
        <p className="hint">Locks when the over starts. Right bucket 10 points, next bucket 3.</p>
        {mine.length > 0 && <ul className="history">{mine.slice(0, 5).map((p) => <li key={`${p.cycle}-${p.innings}-${p.over}`}>Over {p.over} (inns {p.innings}): {p.bucket} → {p.status === 'open' ? 'waiting' : p.status === 'void' ? 'void, innings ended' : `${p.actualRuns} runs, +${p.points}`}</li>)}</ul>}
      </section>
      <section className="card">
        <h2>Leaderboard</h2>
        {board === null ? <p>Loading…</p> : !board.length ? <p>No points yet. Make the first call.</p> : (
          <table className="board"><thead><tr><th scope="col">#</th><th scope="col">Fan</th><th scope="col">Pts</th><th scope="col">Exact</th></tr></thead>
            <tbody>{board.map((r) => <tr key={r.userId} className={r.userId === session?.user.id ? 'me' : ''}><td>{r.rank}</td><th scope="row">{r.name}</th><td>{r.points}</td><td>{r.exact}</td></tr>)}</tbody></table>
        )}
      </section>
    </>
  );
}

export function Chat({ messages, session, call, needLogin }) {
  const [text, setText] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const list = useRef(null);
  useEffect(() => { list.current?.scrollTo(0, list.current.scrollHeight); }, [messages]);

  async function send(e) {
    e.preventDefault();
    if (!text.trim()) return;
    setBusy(true); setErr('');
    const sent = text;
    // clear only what was sent: the fan may already be typing the next message
    try { await call('/matches/demo/chat', { text: sent }); setText((now) => (now === sent ? '' : now)); } catch (x) { setErr(x.message); } finally { setBusy(false); }
  }
  return (
    <section className="card">
      <h2>Fan chat</h2>
      <ul className="chat" ref={list} role="log" aria-label="Chat messages" tabIndex={0}>
        {!messages.length && <li>No messages yet. Say hello.</li>}
        {messages.map((m) => <li key={m.id}><strong>{m.name}</strong> {m.text}</li>)}
      </ul>
      {!session ? <Gate needLogin={needLogin} what="chat" /> : (
        <form onSubmit={send}>
          <label className="sr" htmlFor="chat">Message</label>
          <input id="chat" value={text} onChange={(e) => setText(e.target.value)} maxLength={280} placeholder="Cheer politely…" autoComplete="off" />
          <button disabled={busy || !text.trim()}>{busy ? '…' : 'Send'}</button>
        </form>
      )}
      <p className="err" role="alert">{err}</p>
    </section>
  );
}

const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;

export function Ask({ session, call, needLogin }) {
  const [q, setQ] = useState('');
  const [thread, setThread] = useState([]);
  const [busy, setBusy] = useState(false);
  const [listening, setListening] = useState(false);

  async function ask(question, speak) {
    if (!question.trim() || busy) return;
    setBusy(true); setQ('');
    let answer;
    try { answer = (await call('/matches/demo/ask', { question })).answer; } catch (e) { answer = e.message; }
    setThread((t) => [{ question, answer, id: Date.now() }, ...t].slice(0, 10));
    setBusy(false);
    if (speak && window.speechSynthesis) speechSynthesis.speak(new SpeechSynthesisUtterance(answer));
  }
  function listen() {
    const r = new Recognition();
    r.lang = 'en-IN';
    r.onresult = (e) => ask(e.results[0][0].transcript, true);
    r.onend = () => setListening(false);
    r.onerror = () => setListening(false);
    setListening(true); r.start();
  }
  if (!session) return <Gate needLogin={needLogin} what="ask the match" />;
  return (
    <section className="card">
      <h2>Ask the match</h2>
      <div className="suggest">{['Who is the top scorer?', 'What is the run rate?', 'Who has the most wickets?'].map((s) => <button key={s} onClick={() => ask(s)}>{s}</button>)}</div>
      <form onSubmit={(e) => { e.preventDefault(); ask(q); }}>
        <label className="sr" htmlFor="q">Your question</label>
        <input id="q" value={q} onChange={(e) => setQ(e.target.value)} maxLength={200} placeholder="Ask about this match" />
        {Recognition && <button type="button" onClick={listen} disabled={listening} aria-label="Ask by voice">{listening ? '…' : '🎤'}</button>}
        <button disabled={busy || !q.trim()}>Ask</button>
      </form>
      <div aria-live="polite">
        {busy && <p>Checking the scorebook…</p>}
        {thread.map((t) => <div className="qa" key={t.id}><p><strong>{t.question}</strong></p><p>{t.answer}</p></div>)}
        {!thread.length && !busy && <p className="hint">Answers come only from this match's ball data.</p>}
      </div>
    </section>
  );
}

export function AuthDialog({ onDone, onClose }) {
  const [signup, setSignup] = useState(false);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const ref = useRef(null);
  useEffect(() => { ref.current.showModal(); }, []);
  async function submit(e) {
    e.preventDefault();
    setBusy(true); setErr('');
    try { onDone(await api(`/auth/${signup ? 'signup' : 'login'}`, { body: Object.fromEntries(new FormData(e.target)) })); } catch (x) { setErr(x.message); setBusy(false); }
  }
  return (
    <dialog ref={ref} onClose={onClose} aria-labelledby="auth-title">
      <h2 id="auth-title">{signup ? 'Create your account' : 'Log in'}</h2>
      <form onSubmit={submit} className="stack">
        {signup && <label>Name<input name="name" required maxLength={40} autoComplete="nickname" /></label>}
        <label>Email<input name="email" type="email" required autoComplete="email" /></label>
        <label>Password<input name="password" type="password" required minLength={6} autoComplete={signup ? 'new-password' : 'current-password'} /></label>
        <p className="err" role="alert">{err}</p>
        <button disabled={busy}>{busy ? 'Please wait…' : signup ? 'Sign up' : 'Log in'}</button>
        <button type="button" className="link" onClick={() => { setSignup(!signup); setErr(''); }}>{signup ? 'I already have an account' : 'New here? Sign up'}</button>
        <button type="button" className="link" onClick={() => ref.current.close()}>Cancel</button>
      </form>
    </dialog>
  );
}
