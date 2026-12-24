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

  app.enableCors({
    origin: [
      'http://localhost:5173',
      'http://127.0.0.1:5173',
    ],

    exposedHeaders: [
      'Location',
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