import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { api, store } from './api.js';

const empty = { balls: [], chat: [], summaries: [], leaderboard: null, open: null, lastSeq: 0, loaded: false };

function reducer(s, a) {
  switch (a.type) {
    case 'snapshot': return { ...s, loaded: true, balls: a.balls, open: a.match.openPrediction, lastSeq: a.match.lastSeq, summaries: a.summaries };
    case 'ball': {
      if (a.seq <= s.lastSeq) return s; // duplicate after reconnect
      const newGame = s.balls.length && s.balls[0].cycle !== a.cycle;
      return { ...s, balls: newGame ? [a] : [...s.balls, a], lastSeq: a.seq, open: a.open };
    }
    case 'commentary': return { ...s, balls: s.balls.map((b) => (b.seq === a.seq ? { ...b, commentary: a.text, ai: a.source === 'ai' } : b)) };
    case 'chats': return { ...s, chat: a.messages };
    case 'chat': return s.chat.some((m) => m.id === a.id) ? s : { ...s, chat: [...s.chat.slice(-99), a] };
    case 'leaderboard': return { ...s, leaderboard: a.leaderboard };
    case 'summary': return { ...s, summaries: [a, ...s.summaries].slice(0, 2) };
    default: return s;
  }
}

/** REST snapshot first, then a socket from the last seq. Every reconnect sends the newest seq. */
export function useMatch() {
  const [state, dispatch] = useReducer(reducer, empty);
  const [status, setStatus] = useState('connecting');
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const seq = useRef(0);

  useEffect(() => {
    let ws, timer, watchdog, stopped = false, delay = 500;
    const retry = () => { if (!stopped) { timer = setTimeout(connect, delay); delay = Math.min(delay * 2, 8000); } };
    function connect() {
      clearTimeout(timer);
      if (stopped) return;
      ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws?matchId=demo&since=${seq.current}`);
      const mine = ws;
      // balls arrive every few seconds, so 10s of silence means a dead connection
      const alive = () => { clearTimeout(watchdog); watchdog = setTimeout(() => mine.close(), 10000); };
      alive();
      mine.onopen = () => { delay = 500; setStatus('live'); };
      mine.onmessage = (e) => {
        alive();
        const m = JSON.parse(e.data);
        if (m.type === 'ball') seq.current = Math.max(seq.current, m.seq);
        dispatch(m);
      };
      mine.onclose = () => { clearTimeout(watchdog); if (mine === ws) { setStatus('reconnecting'); retry(); } };
    }
    (async () => {
      try {
        const snap = await api('/matches/demo/state');
        if (stopped) return;
        dispatch({ type: 'snapshot', ...snap });
        seq.current = snap.match.lastSeq;
        setError('');
        connect();
        api('/matches/demo/chat').then((d) => dispatch({ type: 'chats', messages: d.messages })).catch(() => {});
      } catch (e) {
        setError(e.message); setStatus('offline');
        timer = setTimeout(() => setAttempt((n) => n + 1), 5000);
      }
    })();
    const offline = () => { setStatus('offline'); ws?.close(); };
    const online = () => setAttempt((n) => n + 1);
    addEventListener('offline', offline); addEventListener('online', online);
    return () => { stopped = true; clearTimeout(timer); clearTimeout(watchdog); ws?.close(); removeEventListener('offline', offline); removeEventListener('online', online); };
  }, [attempt]);

  // keep the last scorecard for offline opening
  useEffect(() => { if (state.balls.length) store.set('kb-last', state.balls); }, [state.balls]);

  return { ...state, status, error, retry: useCallback(() => setAttempt((n) => n + 1), []) };
}
