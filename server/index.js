import { createApp } from './app.js';
import { loadConfig } from './config.js';

const config = loadConfig();
const app = await createApp(config);
app.server.listen(config.port, () => console.log(`Krikbuzz Live on :${config.port} (llm: ${config.llm.key ? `${config.llm.provider}/${config.llm.model}` : 'off, using data templates'})`));
if (config.simulator) app.startSimulator();
for (const s of ['SIGINT', 'SIGTERM']) process.once(s, async () => { await app.close(); process.exit(0); });
