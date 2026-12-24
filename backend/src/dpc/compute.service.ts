import {
    HttpException,
    Injectable,
    InternalServerErrorException,
    UnprocessableEntityException,
} from '@nestjs/common';
import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { DataSource } from 'typeorm';

const fields = ['a', 'b', 'n', 'workers', 'method', 'order', 'mode', 'start_method', 'profile'];

@Injectable()
export class ComputeService {
    private busy = false;

    constructor(private readonly db: DataSource) {}

    calculate(input: Record<string, unknown>) {
        if (!input || typeof input !== 'object' || Array.isArray(input) ||
            Object.keys(input).some(key => !fields.includes(key))) {
            throw new UnprocessableEntityException('Invalid compute payload');
        }

        const { a, b, n, workers, method, order, mode = 'local',
            start_method = 'spawn', profile = false } = input;

        if (typeof a !== 'number' || typeof b !== 'number' ||
            !(0 <= a && a < b && b <= 24) ||
            typeof workers !== 'number' || ![1, 2, 4].includes(workers) ||
            typeof n !== 'number' || !Number.isInteger(n) || n < workers || n > 64000000 ||
            method !== 'midpoint' || (order !== 'forward' && order !== 'reverse') ||
            (mode !== 'local' && mode !== 'locked' && mode !== 'unsafe') ||
            (start_method !== 'spawn' && start_method !== 'fork') ||
            typeof profile !== 'boolean') {
            throw new UnprocessableEntityException('Invalid integration parameters');
        }

        return this.run(async () => ({ a, b, n, workers, method, order, mode, start_method, profile }));
    }

    histogram(workers: string = '4') {
        if (typeof workers !== 'string' || !['1', '2', '4'].includes(workers)) {
            throw new UnprocessableEntityException('Expected 1, 2 or 4 workers');
        }
        return this.run(async () => {
            const rows: { positions: number }[] = await this.db.query(`
                SELECT COUNT(l.product_id)::int AS positions
                FROM shop_orders o
                LEFT JOIN order_lines l ON l.order_id = o.id
                GROUP BY o.id
            `);
            return { workers: Number(workers), items: rows.map(row => row.positions) };
        });
    }

    private async run(prepare: () => Promise<object>): Promise<object> {
        if (this.busy) throw new HttpException('Calculation in progress', 429);
        this.busy = true;
        try {
            const data = await prepare();
            return await new Promise<object>((accept, reject) => {
                const child = spawn('python3', ['-I', resolve(process.cwd(), 'compute.py')], {
                    detached: true,
                    env: { PATH: process.env.PATH },
                    stdio: ['pipe', 'pipe', 'inherit'],
                });
                const timer = setTimeout(() => {
                    if (child.pid) {
                        try {
                            process.kill(-child.pid, 'SIGKILL');
                        } catch {
                            child.kill('SIGKILL');
                        }
                    }
                }, 90000);
                let output = '';
                child.stdout.setEncoding('utf8');
                child.stdout.on('data', chunk => { output += chunk; });
                child.stdin.on('error', () => child.kill());
                child.on('error', () => {
                    clearTimeout(timer);
                    reject(new InternalServerErrorException('Cannot start calculation'));
                });
                child.on('close', code => {
                    clearTimeout(timer);
                    try {
                        if (code !== 0) throw new Error();
                        accept(JSON.parse(output));
                    } catch {
                        reject(new InternalServerErrorException('Calculation failed'));
                    }
                });
                child.stdin.end(JSON.stringify(data));
            });
        } finally {
            this.busy = false;
        }
    }
}
