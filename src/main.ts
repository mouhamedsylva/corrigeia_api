import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { Logger } from 'nestjs-pino';
import { AppModule } from './app.module.js';
import { AppConfig } from './config/app-config.service.js';
import { setupApp } from './setup-app.js';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, { bufferLogs: true });
  app.useLogger(app.get(Logger));
  setupApp(app);
  const port = app.get(AppConfig).get('PORT');
  await app.listen(port);
  app
    .get(Logger)
    .log(`API prête sur http://localhost:${port}/api/v1 — docs : /docs`);
}
await bootstrap();
