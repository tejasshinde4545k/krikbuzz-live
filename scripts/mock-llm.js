// Stand-in for an OpenAI-compatible LLM, for testing the AI paths without a key.
import http from 'node:http';
http.createServer((req, res) => {
  let raw = '';
  req.on('data', (d) => (raw += d));
  req.on('end', () => {
    const [sys, user] = JSON.parse(raw).messages.map((m) => m.content);
    let out = 'ok';
    if (sys.includes('commentary')) out = JSON.stringify(JSON.parse(user).map((b, i) => (i % 3 === 2 ? 'He brings up a brilliant fifty!' : `${b.bowler} runs in and ${b.batter} meets it.`)));
    else if (sys.includes('moderate')) out = JSON.stringify({ abusive: /useless idiot/.test(user) });
    else if (sys.includes('Classify')) out = JSON.stringify({ intent: /quickest scorer/.test(user) ? 'top_scorer' : 'unsupported' });
    res.end(JSON.stringify({ choices: [{ message: { content: out } }] }));
  });
}).listen(4010);
