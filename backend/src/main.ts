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

  app.use(requestLogger);

  const origins = ['http://localhost:5173', 'http://127.0.0.1:5173'];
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

    allowedHeaders: ['Authorization', 'Content-Type', 'If-Match', 'Idempotency-Key', 'traceparent'],
    methods: ['GET', 'POST', 'PATCH', 'OPTIONS'],
    exposedHeaders: [
      'Location',
      'ETag',
      'X-Request-ID',
      'X-Instance-ID',
      'Idempotency-Replayed',
      'Retry-After',
    ],
  });

  app.useGlobalFilters(
      new ProblemDetailsFilter(),
  );

  app.enableShutdownHooks();

  const port = Number(
      process.env.PORT ?? 3000,
  );

  const host =
      process.env.BIND_HOST ?? '127.0.0.1';

  await app.listen(port, host);
}

void bootstrap();
