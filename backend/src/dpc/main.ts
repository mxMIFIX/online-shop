import 'dotenv/config';
import { ComputeService } from './compute.service';

import {
    Body,
    Query,
    Controller,
    Get,
    Header,
    Headers,
    HttpCode,
    Module,
    Param,
    ParseUUIDPipe,
    Post,
    Res,
    HttpException,
    UnauthorizedException,
    UseGuards,
    ExecutionContext,
} from '@nestjs/common';

import { NestFactory } from '@nestjs/core';
import { TypeOrmModule } from '@nestjs/typeorm';

import type {
    Request,
    Response,
} from 'express';

import {
    databaseConfig,
} from '../database/database.config';

import {
    requestLogger,
} from '../common/middleware/request-logger.middleware';

import {
    ProblemDetailsFilter,
} from '../common/filters/problem-details.filter';

import { AppController } from '../app.controller';

import {
    DpcService,
    Job,
} from './dpc.service';

import {
    OrderProcessor,
    EffectReceiver,
    nowMs,
} from './order-processor';

class TokenGuard {

    canActivate(context: ExecutionContext): boolean {

        const req = context
            .switchToHttp()
            .getRequest<Request>();

        if (
            req.headers.authorization !==
            'Bearer ' + process.env.API_TOKEN
        ) {
            throw new UnauthorizedException();
        }

        return true;
    }
}

@Controller('v1')
@UseGuards(TokenGuard)
class OrdersApi {

    constructor(
        private readonly service: DpcService,
        private readonly compute: ComputeService,
    ) {}

    @Post('compute')
    @HttpCode(200)
    calculate(@Body() input: Record<string, unknown>) {
        return this.compute.calculate(input);
    }

    @Get('histogram')
    histogram(@Query('workers') workers?: string) {
        return this.compute.histogram(workers);
    }

    @Post('order-requests')
    @HttpCode(202)
    async submit(
        @Body() body: Job,
        @Headers('idempotency-key') key: string | undefined,
        @Res({ passthrough: true }) res: Response,
    ) {

        try {

            const result = await this.service.submit(
                body,
                res.locals.received,
                key,
            );

            res.location(
                '/v1/order-requests/' + result.id,
            );

            return result;

        } catch (e) {

            if (
                e instanceof HttpException &&
                [429, 503].includes(e.getStatus())
            ) {
                res.setHeader('Retry-After', '1');
            }

            throw e;
        }
    }

    @Get('order-requests/:id')
    read(
        @Param('id', ParseUUIDPipe) id: string,
    ) {
        return this.service.read(id);
    }

    @Get('stock/:id')
    stock(
        @Param('id', ParseUUIDPipe) id: string,
    ) {
        return this.service.stock(id);
    }
}

@Controller('metrics')
class MetricsApi {

    constructor(
        private readonly service: DpcService,
    ) {}

    @Get()
    metrics() {
        return this.service.metrics();
    }

    @Get('prom')
    @Header('Content-Type', 'text/plain; version=0.0.4')
    prom() {

        const {
            latency_ms,
            ...m
        } = this.metrics();

        return Object.entries({
            ...m,
            ...latency_ms,
        })
            .filter(([, v]) => v != null)
            .map(([k, v]) => 'starstore_' + k + ' ' + v)
            .join('\n') + '\n';
    }
}

@Module({
    imports: [
        TypeOrmModule.forRoot(databaseConfig),
    ],

    controllers: [
        AppController,
        OrdersApi,
        EffectReceiver,
        MetricsApi,
    ],

    providers: [
        ComputeService,
        DpcService,
        OrderProcessor,
    ],
})
class DpcModule {}

async function bootstrap() {

    if (!process.env.API_TOKEN?.trim()) {
        throw new Error('API_TOKEN missing');
    }

    const app = await NestFactory.create(DpcModule);

    app.use((
        _req: Request,
        res: Response,
        next: () => void,
    ) => {

        res.locals.received = nowMs();

        next();
    });

    app.use(requestLogger);

    app.useGlobalFilters(
        new ProblemDetailsFilter(),
    );

    await app.listen(
        Number(process.env.PORT ?? 8000),
        process.env.BIND_HOST ?? '127.0.0.1',
    );

    const service = app.get(DpcService);

    let stopping = false;

    async function stop() {

        if (stopping) {
            return;
        }

        stopping = true;

        await service.drain();

        await app.close();

        console.log(JSON.stringify({
            event: 'drained',
            ...service.metrics(),
        }));
    }

    process.on('SIGTERM', stop);
    process.on('SIGINT', stop);
}

void bootstrap();