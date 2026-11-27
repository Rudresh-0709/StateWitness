import http from 'node:http';
import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import express, { type Request, type Response } from 'express';
import { z } from 'zod';
import type { HealthResponse } from './shared/types.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config({ path: path.resolve(__dirname, '.env') });

const GatewayEnvSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  HOST: z.string().default('0.0.0.0'),
  SERVER_PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  TARGET_APP_PORT: z.coerce.number().int().min(1).max(65535).default(5174),
  DASHBOARD_PORT: z.coerce.number().int().min(1).max(65535).default(5173),
  NODE_ENV: z.string().default('development'),
});

const env = GatewayEnvSchema.parse(process.env);
const isProd = env.NODE_ENV === 'production';

function checkPortOpen(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host: '127.0.0.1', port });
    const done = (open: boolean) => {
      socket.removeAllListeners();
      socket.destroy();
      resolve(open);
    };
    socket.setTimeout(300);
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
    socket.once('timeout', () => done(false));
  });
}

async function waitForPort(port: number, label: string, timeoutMs = 15000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await checkPortOpen(port)) {
      return;
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  console.warn(`[gateway] Proceeding without ready confirmation for ${label} (port ${port})`);
}

function proxyRequest(
  req: Request,
  res: Response,
  targetPort: number,
  retriesLeft = 25
): void {
  const targetHeaders: http.OutgoingHttpHeaders = { ...req.headers };
  delete targetHeaders.connection;
  delete targetHeaders['keep-alive'];
  targetHeaders.host = `127.0.0.1:${targetPort}`;
  targetHeaders.connection = 'close';

  const proxyReq = http.request(
    {
      hostname: '127.0.0.1',
      port: targetPort,
      path: req.originalUrl,
      method: req.method,
      headers: targetHeaders,
      agent: false,
    },
    (proxyRes) => {
      if (!res.headersSent) {
        const responseHeaders = { ...proxyRes.headers };
        delete responseHeaders['keep-alive'];
        res.writeHead(proxyRes.statusCode ?? 502, responseHeaders);
      }
      proxyRes.pipe(res, { end: true });
    }
  );

  const abortUpstream = () => {
    if (!proxyReq.destroyed) {
      proxyReq.destroy();
    }
  };

  req.once('aborted', abortUpstream);

  proxyReq.on('error', (err: NodeJS.ErrnoException) => {
    req.off('aborted', abortUpstream);
    if (
      (err.code === 'ECONNREFUSED' || err.code === 'ECONNRESET') &&
      retriesLeft > 0 &&
      !res.headersSent &&
      (req.method === 'GET' || req.method === 'HEAD')
    ) {
      setTimeout(() => {
        proxyRequest(req, res, targetPort, retriesLeft - 1);
      }, 200);
      return;
    }

    if (!res.headersSent) {
      res.status(502).json({
        error: 'Upstream workspace service unavailable',
        targetPort,
        detail: err.message,
      });
    }
  });

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    req.pipe(proxyReq, { end: true });
  } else {
    proxyReq.end();
  }
}

const app = express();

if (isProd) {
  const targetDist = path.resolve(__dirname, 'target-app/dist');
  const dashboardDist = path.resolve(__dirname, 'dashboard/dist');

  app.get('/health', (_req: Request, res: Response<HealthResponse>) => {
    res.status(200).json({
      status: 'ok',
      service: 'statewitness-server',
      phase: 1,
      timestamp: new Date().toISOString(),
    });
  });

  app.use((req, res, next) => {
    if (req.originalUrl === '/dashboard') {
      res.redirect(302, '/dashboard/');
      return;
    }
    next();
  });

  if (fs.existsSync(dashboardDist)) {
    app.use('/dashboard', express.static(dashboardDist));
    app.get('/dashboard/*', (_req, res) => {
      res.sendFile(path.join(dashboardDist, 'index.html'));
    });
  }

  if (fs.existsSync(targetDist)) {
    app.use('/', express.static(targetDist));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(targetDist, 'index.html'));
    });
  }
} else {
  // Dev mode: proxy port 3000 cleanly to StateWitness workspace servers
  app.use('/health', (req, res) => {
    proxyRequest(req, res, env.SERVER_PORT);
  });

  app.use('/api', (req, res) => {
    proxyRequest(req, res, env.SERVER_PORT);
  });

  app.use((req, res, next) => {
    if (req.originalUrl === '/dashboard') {
      res.redirect(302, '/dashboard/');
      return;
    }
    next();
  });

  app.use('/dashboard', (req, res) => {
    proxyRequest(req, res, env.DASHBOARD_PORT);
  });

  app.use('/', (req, res) => {
    proxyRequest(req, res, env.TARGET_APP_PORT);
  });
}

async function start(): Promise<void> {
  if (!isProd) {
    await Promise.all([
      waitForPort(env.TARGET_APP_PORT, 'target-app'),
      waitForPort(env.SERVER_PORT, 'server'),
      waitForPort(env.DASHBOARD_PORT, 'dashboard'),
    ]);
  }

  app.listen(env.PORT, env.HOST, () => {
    console.log(
      `[gateway] StateWitness preview gateway listening on http://localhost:${env.PORT} (${isProd ? 'production' : `dev -> target-app:${env.TARGET_APP_PORT}, dash:${env.DASHBOARD_PORT}, server:${env.SERVER_PORT}`})`
    );
  });
}

void start();
