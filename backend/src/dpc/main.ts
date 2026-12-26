import { ShipmentService } from './shipment.service';
import { readFile } from 'node:fs/promises';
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
        private readonly shipping: ShipmentService,
    ) {}

    @Get('coordinator')
    @Header('Cache-Control', 'no-store')
    coordinator(@Query('scope') scope?: string) {
        return this.shipping.coordinator(scope);
    }

    @Get('history/check')
    @Header('Cache-Control', 'no-store')
    checkHistory(@Query('scope') scope?: string) {
        return this.shipping.checkHistory(scope);
    }

    @Get('history')
    @Header('Cache-Control', 'no-store')
    history(@Query('scope') scope?: string, @Query('after') after?: string) {
        return this.shipping.history(scope, after);
    }

    private async readPanel(run: unknown, kind: 'panel' | 'batch') {
        const id = run === undefined ? 'live' : run;
        if (typeof id !== 'string' || !/^[a-z0-9-]{1,64}$/.test(id)) {
            throw new HttpException('Invalid experiment identifier', 422);
        }
        try {
            const raw = await readFile('/panel/' + id + '/' + kind + '.json', 'utf8');
            return JSON.parse(raw);
        } catch (error) {
            if (id !== 'live' && (error as NodeJS.ErrnoException).code === 'ENOENT') {
                throw new HttpException('Experiment result not found', 404);
            }
            throw new HttpException('Panel unavailable', 503);
        }
    }

    @Get('panel')
    @Header('Cache-Control', 'no-store')
    panel(@Query('run') run?: string) {
        return this.readPanel(run, 'panel');
    }

    @Get('panel/batch')
    @Header('Cache-Control', 'no-store')
    batchPanel(@Query('run') run?: string) {
        return this.readPanel(run, 'batch');
    }

    private async reportRequest(path: string, data?: object) {
        try {
            const response = await fetch('http://spark-runner:8095/' + path, {
                method: data ? 'POST' : 'GET',
                headers: { 'Content-Type': 'application/json' },
                body: data ? JSON.stringify(data) : undefined,
                signal: AbortSignal.timeout(30000),
            });
            if (response.status === 409) throw new HttpException('Report already running', 409);
            if (response.status === 422) throw new HttpException('Invalid report parameters', 422);
            if (!response.ok) throw new Error('Report service error');
            return await response.json();
        } catch (error) {
            if (error instanceof HttpException) throw error;
            throw new HttpException('Spark runner unavailable', 503);
        }
    }

    @Post('reports/main/refresh')
    @HttpCode(202)
    @Header('Location', '/v1/reports/main')
    @Header('Retry-After', '2')
    refreshReport(@Body() body?: Record<string, unknown>) {
        const options = body ?? {};
        if (typeof options !== 'object' || Array.isArray(options) ||
            Object.keys(options).some(k => k !== 'mode' && k !== 'dataset')) {
            throw new HttpException('Invalid report parameters', 422);
        }
        return this.reportRequest('refresh', {
            dataset: options.dataset ?? 'small',
            mode: options.mode ?? 'shuffle',
        });
    }

    @Get('reports/main')
    @Header('Cache-Control', 'no-store')
    reportStatus() {
        return this.reportRequest('status');
    }

    @Get('reports/main/reference')
    reference(@Query('dataset') dataset: string = 'small') {
        if (dataset !== 'small' && dataset !== 'large') throw new HttpException('Invalid dataset', 422);
        return this.reportRequest('reference?dataset=' + dataset);
    }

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
        ShipmentService,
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