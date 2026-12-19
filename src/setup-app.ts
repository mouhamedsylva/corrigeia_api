import {
  type INestApplication,
  StandardSchemaValidationPipe,
  VersioningType,
} from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import helmet from 'helmet';
import { ProblemDetailsFilter } from './common/http/problem-details.filter.js';
import { AppConfig } from './config/app-config.service.js';

/** HTTP setup shared by the server and the e2e tests. Routes live under /api/v1. */
export function setupApp(app: INestApplication): void {
  const config = app.get(AppConfig);

  // Behind a reverse proxy (Caddy, Docker network), take the client address
  // from X-Forwarded-For, otherwise every teacher shares one rate limit.
  // Only loopback and private-network proxies are trusted.
  (
    app.getHttpAdapter().getInstance() as {
      set(key: string, value: unknown): void;
    }
  ).set('trust proxy', 'loopback, uniquelocal');

  app.setGlobalPrefix('api');
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
  app.use(helmet());
  app.enableCors({ origin: config.get('CORS_ORIGINS'), credentials: false });
  app.useGlobalPipes(new StandardSchemaValidationPipe());
  app.useGlobalFilters(new ProblemDetailsFilter());
  app.enableShutdownHooks();

  if (!config.isProduction) {
    const document = SwaggerModule.createDocument(
      app,
      new DocumentBuilder()
        .setTitle('CorrigeIA API')
        .setDescription(
          'Correction assistée de copies manuscrites. Les erreurs suivent la RFC 9457.',
        )
        .setVersion('1')
        .addBearerAuth()
        .addSecurityRequirements('bearer')
        .build(),
    );
    SwaggerModule.setup('docs', app, document);
  }
}
