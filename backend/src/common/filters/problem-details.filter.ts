import {
    ArgumentsHost,
    Catch,
    ExceptionFilter,
    HttpException,
    HttpStatus,
    Logger,
} from '@nestjs/common';

import { Request, Response } from 'express';
import { STATUS_CODES } from 'node:http';

import type { ProblemDetailsDto } from '../../../../shared/dto';

@Catch()
export class ProblemDetailsFilter implements ExceptionFilter {

    private readonly logger = new Logger(ProblemDetailsFilter.name);

    catch(exception: unknown, host: ArgumentsHost) {

        const context = host.switchToHttp();

        const response = context.getResponse<Response>();
        const request = context.getRequest<Request>();

        const status = exception instanceof HttpException
            ? exception.getStatus()
            : HttpStatus.INTERNAL_SERVER_ERROR;

        let detail = 'Internal server error';

        if (
            exception instanceof HttpException &&
            (status < 500 || status === 503)
        ) {
            const error = exception.getResponse();

            if (typeof error === 'string') {
                detail = error;
            } else if ('message' in error) {
                detail = Array.isArray(error.message)
                    ? error.message.join(', ')
                    : String(error.message);
            } else {
                detail = exception.message;
            }
        } else {
            this.logger.error('Unexpected server error');
        }

        const problem: ProblemDetailsDto = {
            type: 'about:blank',
            title: STATUS_CODES[status] ?? 'Error',
            status,
            detail,
            instance: request.path,
        };

        response
            .status(status)
            .type('application/problem+json')
            .json(problem);
    }
}