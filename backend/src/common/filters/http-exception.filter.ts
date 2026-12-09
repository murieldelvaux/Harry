import {
  ExceptionFilter,
  Catch,
  ArgumentsHost,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { Request, Response } from 'express';

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request>();

    const status =
      exception instanceof HttpException
        ? exception.getStatus()
        : HttpStatus.INTERNAL_SERVER_ERROR;

    const exceptionResponse =
      exception instanceof HttpException ? exception.getResponse() : null;

    let message = 'Erro interno do servidor.';
    let code: string | undefined;
    if (exception instanceof HttpException) {
      if (typeof exceptionResponse === 'string') {
        message = exceptionResponse;
      } else if (typeof exceptionResponse === 'object' && exceptionResponse !== null) {
        message = (exceptionResponse as any).message || 'Erro na requisição.';
        if (typeof (exceptionResponse as any).code === 'string') {
          code = (exceptionResponse as any).code;
        }
      }
    }

    const logMessage =
      exception instanceof Error ? exception.message : String(message);
    this.logger.error(`[${request.method}] ${request.url} - Error: ${logMessage}`, (exception as any)?.stack);

    const origin = request.headers.origin;
    if (origin && !response.getHeader('access-control-allow-origin')) {
      response.setHeader('Access-Control-Allow-Origin', origin);
      response.setHeader('Access-Control-Allow-Credentials', 'true');
    }

    response.status(status).json({
      statusCode: status,
      ...(code ? { code } : {}),
      timestamp: new Date().toISOString(),
      path: request.url,
      message,
    });
  }
}
