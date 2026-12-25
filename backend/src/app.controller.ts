import {
    Controller,
    SetMetadata,
    Get,
} from '@nestjs/common';

@Controller()
export class AppController {

    @Get('health')
    @SetMetadata('publicWeb', true)
    health() {

        return {
            status: 'ok',
            instance: process.env.INSTANCE_ID ?? 'local',
        };
    }
}