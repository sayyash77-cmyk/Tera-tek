/**
 * Tera Pro Full-Stack Express Server (Port 3000).
 * Serves REST API backed by local SQLite (better-sqlite3) and mounts Vite in development.
 */

import express from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import { getDb } from './src/db/database.ts';
import { createApiRouter } from './src/api/router.ts';

async function startServer() {
  // Initialize SQLite database & system master defaults
  getDb();

  const app = express();
  const httpServer = http.createServer(app);
  app.use(express.json({ limit: '25mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, app: 'Tera Pro', db: 'sqlite' });
  });

  app.use('/api', createApiRouter());

  const isProd = process.env.NODE_ENV === 'production';
  const distPath = path.resolve(process.cwd(), 'dist');

  if (!isProd || !fs.existsSync(distPath)) {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const PORT = Number(process.env.PORT) || 3000;
  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Tera Pro server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Tera Pro server:', err);
  process.exit(1);
});
