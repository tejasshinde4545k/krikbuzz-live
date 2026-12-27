import { useMemo, useRef, useState } from 'react';
import { api, store } from './api.js';
import { useMatch } from './useMatch.js';
import { scorecard } from '../../shared/cricket.js';
import { Scoreboard, Feed, Card } from './Live.jsx';
import { Predict, Chat, Ask, AuthDialog } from './Social.jsx';

const TABS = ['Live', 'Scorecard', 'Predict', 'Chat', 'Ask'];

export default function App() {
  const match = useMatch();
  const [tab, setTab] = useState('Live');
  const [session, setSession] = useState(() => store.get('kb-session'));
  const [authOpen, setAuthOpen] = useState(false);
  const [notice, setNotice] = useState('');
  const tabs = useRef([]);

  const balls = match.loaded ? match.balls : store.get('kb-last') ?? [];
  const card = useMemo(() => scorecard(balls), [balls]);
  const login = (s) => { store.set('kb-session', s); setSession(s); setAuthOpen(false); };
  const logout = () => login(null);
  const needLogin = () => setAuthOpen(true);
  /** Authenticated call that drops an expired session. */
  const call = async (path, body) => {
    try { return await api(path, { token: session?.token, body }); } catch (e) {
      if (e.status === 401) { logout(); needLogin(); }
      throw e;
    }
  };

  const onKey = (e, i) => {
    const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!d) return;
    const n = (i + d + TABS.length) % TABS.length;
    setTab(TABS[n]); tabs.current[n].focus();
  };

  async function enablePush() {
    if (!session) return needLogin();
    try {
      if (!('PushManager' in window)) throw new Error('This browser does not support push. On iPhone, add the app to the Home Screen first.');
      if ((await Notification.requestPermission()) !== 'granted') throw new Error('Notifications are blocked in browser settings.');
      const reg = await navigator.serviceWorker.ready;
      const { key } = await api('/push/key');
      const raw = atob(key.replace(/-/g, '+').replace(/_/g, '/'));
      const subscription = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: Uint8Array.from(raw, (c) => c.charCodeAt(0)) });
      await call('/push/subscribe', { subscription });
      setNotice('Wicket alerts are on.');
    } catch (e) { setNotice(e.message); }
  }

  return (
    <div className="app">
      <a className="skip" href="#panel">Skip to content</a>
      <header>
        <h1>Krikbuzz <span>Live</span></h1>
        <span className={`pill ${match.status}`} role="status">{match.status === 'live' ? '● Live' : match.status === 'offline' ? 'Offline: saved scorecard' : 'Reconnecting…'}</span>
        <button className="link" onClick={enablePush} aria-label="Turn on wicket notifications">🔔</button>
        {session ? <button className="link" onClick={logout}>Log out</button> : <button className="link" onClick={needLogin}>Log in</button>}
      </header>
      {notice && <p className="notice" role="status">{notice} <button className="link" onClick={() => setNotice('')}>Dismiss</button></p>}
      <Scoreboard card={card} balls={balls} loading={!match.loaded && !balls.length} />
      <nav role="tablist" aria-label="Match centre">
        {TABS.map((t, i) => (
          <button key={t} ref={(el) => (tabs.current[i] = el)} role="tab" id={`tab-${t}`} aria-selected={tab === t} aria-controls="panel" tabIndex={tab === t ? 0 : -1} onClick={() => setTab(t)} onKeyDown={(e) => onKey(e, i)}>{t}</button>
        ))}
      </nav>
      <main id="panel" role="tabpanel" aria-labelledby={`tab-${tab}`}>
        {match.error && <div className="error" role="alert">{match.error} <button onClick={match.retry}>Retry</button></div>}
        {tab === 'Live' && <Feed balls={balls} summaries={match.summaries} loading={!match.loaded && !match.error} />}
        {tab === 'Scorecard' && <Card card={card} />}
        {tab === 'Predict' && <Predict match={match} session={session} call={call} needLogin={needLogin} />}
        {tab === 'Chat' && <Chat messages={match.chat} session={session} call={call} needLogin={needLogin} />}
        {tab === 'Ask' && <Ask session={session} call={call} needLogin={needLogin} />}
      </main>
      {authOpen && <AuthDialog onDone={login} onClose={() => setAuthOpen(false)} />}
    </div>
  );
}
