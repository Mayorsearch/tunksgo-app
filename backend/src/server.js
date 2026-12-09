import http from 'node:http';
import { createApp } from './app.js';
import { initRealtime } from './realtime.js';

const PORT = Number(process.env.PORT || 4000);
const app = createApp();
const server = http.createServer(app);
initRealtime(server);

server.listen(PORT, () => {
  console.log(`TunksGo backend running on http://localhost:${PORT} (WS: ws://localhost:${PORT}/ws)`);
});

