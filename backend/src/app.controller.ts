import { Controller, Get } from '@nestjs/common';
import { DataSource } from 'typeorm';

@Controller('v1')
export class AppController {
    constructor(private readonly dataSource: DataSource) {}

    @Get('test')
    async test() {
        const [row] = await this.dataSource.query(
            'SELECT current_database() AS database'
        );

        return {
            message: 'Hello from backend!',
            database: row.database,
        };
    }
}