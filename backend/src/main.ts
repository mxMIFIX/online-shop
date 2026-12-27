import { DataSource } from 'typeorm';
import type { Server } from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';
import { OrderExpirationService } from './orders/order-expiration.service';
import type { Request, Response, NextFunction } from 'express';
import { NestFactory } from '@nestjs/core';

import { AppModule } from './app.module';

import {
  ProblemDetailsFilter,
} from './common/filters/problem-details.filter';

import {
  requestLogger,
} from './common/middleware/request-logger.middleware';

async function bootstrap() {

  const app = await NestFactory.create(AppModule);

  let draining = false;
  let active = 0;
  const server = app.getHttpServer() as Server;
  const db = app.get(DataSource);
  let pending: Promise<boolean> | undefined;

  async function databaseReady(): Promise<boolean> {
    if (!db.isInitialized) return false;
    if (!pending) {
      pending = db.query('SELECT 1')
        .then(() => true, () => false)
        .finally(() => { pending = undefined; });
    }
    const timeout = new AbortController();
    try {
      return await Promise.race([
        pending,
        sleep(1000, false, { signal: timeout.signal }),
      ]);
    } finally {
      timeout.abort();
    }
  }

  app.use(requestLogger);
  app.getHttpAdapter().get('/ready', async (_req: Request, res: Response) => {
    const available = !draining && await databaseReady();
    const ready = !draining && available;
    res.setHeader('X-Release', '6');
    res.setHeader('Cache-Control', 'no-store');
    if (!ready) {
      res.status(503).type('application/problem+json').json({
        type: 'about:blank', title: 'Service Unavailable', status: 503,
        detail: draining ? 'Instance draining' : 'Database unavailable',
        instance: _req.path, ready: false, active,
      });
      return;
    }
    res.status(200).json({
      ready, active, instance: process.env.INSTANCE_ID ?? 'local',
    });
  });

  app.use((req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Release', '6');
    if (draining) {
      res.setHeader('Connection', 'close');
      res.setHeader('Retry-After', '2');
      res.status(503).type('application/problem+json').json({
        type: 'about:blank', title: 'Service Unavailable', status: 503,
        detail: 'Instance draining', instance: req.path,
      });
      return;
    }
    active++;
    let finished = false;
    const release = () => {
      if (!finished) active--;
      finished = true;
    };
    res.once('finish', release);
    res.once('close', release);
    next();
  });

  const origins = ['http://localhost:5173', 'http://127.0.0.1:5173', 'http://localhost:8081', 'http://127.0.0.1:8081'];
  app.use((req: Request, res: Response, next: NextFunction) => {
    const origin = req.get('Origin');
    if (origin !== undefined && !origins.includes(origin)) {
      res.status(403).type('application/problem+json').json({
        type: 'about:blank', title: 'Forbidden', status: 403,
        detail: 'Origin not allowed', instance: req.path,
      });
      return;
    }
    next();
  });

  app.enableCors({
    origin: origins,
    credentials: true,

    allowedHeaders: ['X-Request-ID', 'Authorization', 'Content-Type', 'If-Match', 'Idempotency-Key', 'traceparent'],
    methods: ['GET', 'POST', 'PATCH', 'OPTIONS'],
    exposedHeaders: [
      'Location',
      'ETag',
      'X-Catalog-Version',
      'X-Release',
      'X-Request-ID',
      'X-Instance-ID',
      'Idempotency-Replayed',
      'Retry-After',
    ],
  });

  app.useGlobalFilters(
      new ProblemDetailsFilter(),
  );

  const port = Number(
      process.env.PORT ?? 3000,
  );

  const host =
      process.env.BIND_HOST ?? '127.0.0.1';

  await app.listen(port, host);

  async function stop() {
    if (draining) return;
    draining = true;
    const deadline = setTimeout(() => {
      console.error(JSON.stringify({ event: 'drain.timeout', active }));
      server.closeAllConnections();
      process.exit(1);
    }, 20000);
    deadline.unref();
    const expiration = app.get(OrderExpirationService);
    expiration.pause();
    console.log(JSON.stringify({ event: 'drain.started', active }));
    await sleep(2500);
    while (active || expiration.busy) await sleep(50);
    await app.close();
    console.log(JSON.stringify({ event: 'drain.completed', active }));
    clearTimeout(deadline);
  }

  const signal = () => {
    void stop().catch(() => {
      console.error('Cannot close Web server');
      process.exit(1);
    });
  };
  process.once('SIGTERM', signal);
  process.once('SIGINT', signal);
}

void bootstrap();
