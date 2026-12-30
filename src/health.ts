import http, { type IncomingMessage, type Server, type ServerResponse } from 'node:http';

/**
 * Minimal hidden HTTP keep-alive server for Render.com Free Tier & UptimeRobot.
 * Returns `200 OK` plain text on `GET`/`HEAD` for `/` and `/health`.
 * No HTML, no web dashboard, no static assets.
 */
export function createHealthServer(): Server {
  return http.createServer((req: IncomingMessage, res: ServerResponse) => {
    const urlPath = (req.url ?? '').split('?')[0];
    const isPingMethod = req.method === 'GET' || req.method === 'HEAD';
    const isPingPath = urlPath === '/health' || urlPath === '/';

    if (isPingMethod && isPingPath) {
      res.writeHead(200, {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      res.end(req.method === 'HEAD' ? undefined : 'OK');
      return;
    }

    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end(req.method === 'HEAD' ? undefined : 'Not Found');
  });
}

export function startHealthServer(port = Number(process.env.PORT) || 3000): Promise<Server> {
  return new Promise((resolve, reject) => {
    const server = createHealthServer();
    server.once('error', reject);
    server.listen(port, '0.0.0.0', () => {
      console.log(`[health] Listening on 0.0.0.0:${port} (GET /health -> 200 OK)`);
      resolve(server);
    });
  });
}
