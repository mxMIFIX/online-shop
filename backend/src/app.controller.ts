import {
    Controller,
    Get,
} from '@nestjs/common';

@Controller()
export class AppController {

    @Get('health')
    health() {

        return {
            status: 'ok',
            instance: process.env.INSTANCE_ID ?? 'local',
        };
    }
}