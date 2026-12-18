import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import {ProblemDetailsFilter} from "./common/filters/problem-details.filter";

async function bootstrap() {

  const app = await NestFactory.create(AppModule);

  app.enableCors({
    origin: [
      'http://localhost:5173',
      'http://127.0.0.1:5173',
    ],
    exposedHeaders: ['Location', 'X-Request-ID'],
  });

  app.useGlobalFilters(new ProblemDetailsFilter());

  await app.listen(process.env.PORT ?? 3000, '127.0.0.1');
}

void bootstrap();