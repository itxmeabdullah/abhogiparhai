import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer as createViteServer } from 'vite';
import { handleApiRequest } from './server/apiRouter.ts';
import { verifyConfiguredModelsOnStartup } from './server/gemini.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const IS_PRODUCTION = process.env.NODE_ENV === 'production';

async function startServer(): Promise<void> {
  const app = express();

  // Cap JSON payloads at 4MB to stay strictly below Netlify Functions limits.
  app.use(express.json({ limit: '4mb' }));

  app.use('/api', async (req: Request, res: Response) => {
    const headers: Record<string, string | undefined> = {};
    for (const [key, value] of Object.entries(req.headers)) {
      headers[key.toLowerCase()] = Array.isArray(value) ? value[0] : value;
    }

    const fullUrl = new URL(req.originalUrl, `http://localhost:${PORT}`);
    const apiRes = await handleApiRequest({
      method: req.method,
      path: fullUrl.pathname,
      query: fullUrl.searchParams,
      headers,
      body: req.body,
    });

    if (apiRes.headers) {
      for (const [key, value] of Object.entries(apiRes.headers)) {
        res.setHeader(key, value);
      }
    }
    res.status(apiRes.status).json(apiRes.body);
  });

  if (IS_PRODUCTION) {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.use((_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.info(`[Ab Hogi Parhai] Server running at http://0.0.0.0:${PORT}`);
    void verifyConfiguredModelsOnStartup();
  });
}

void startServer();
