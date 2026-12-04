import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import type { NextFunction, Request, Response } from 'express';
import { HttpExceptionFilter } from './common/filters/http-exception.filter';
import { HttpLoggingInterceptor } from './common/interceptors/http-logging.interceptor';
import { ResponseInterceptor } from './common/interceptors/response.interceptor';
import { recordResponse } from './common/metrics/api-traffic';

/**
 * Phase 26.252/253: the API only serves JSON and stored images, never
 * documents. A deny-all policy keeps a response from ever running script
 * or being framed, even if it is opened directly in a browser. Swagger UI
 * (off in production) needs its own scripts and is left out.
 */
export const API_CONTENT_SECURITY_POLICY =
  "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";

export function configureApplication(app: INestApplication): void {
  const configService = app.get(ConfigService);

  app.use((request: Request, response: Response, next: NextFunction) => {
    if (!request.path.startsWith('/docs')) {
      response.setHeader('Content-Security-Policy', API_CONTENT_SECURITY_POLICY);
    }
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    response.setHeader('X-Frame-Options', 'DENY');
    response.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    next();
  });

  app.enableCors({
    origin: configService.getOrThrow<string>('WEB_URL'),
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Authorization', 'Content-Type', 'X-Request-Id'],
  });

  // 29.272: request/5xx counters for the monitor (after the response is sent).
  app.use((_request: Request, response: Response, next: NextFunction) => {
    response.on('finish', () => recordResponse(response.statusCode));
    next();
  });

  app.setGlobalPrefix('api/v1');
  app.useGlobalFilters(new HttpExceptionFilter());
  app.useGlobalInterceptors(new HttpLoggingInterceptor(), new ResponseInterceptor());

  const swaggerEnabled = configService.get<boolean>('SWAGGER_ENABLED', false);

  if (swaggerEnabled) {
    const swaggerConfig = new DocumentBuilder()
      .setTitle('Kurvenfunk API')
      .setDescription('OpenAPI documentation for the Kurvenfunk API')
      .setVersion('1.0')
      .build();

    const document = SwaggerModule.createDocument(app, swaggerConfig);

    SwaggerModule.setup('docs', app, document, {
      jsonDocumentUrl: 'docs/openapi.json',
    });
  }
}
