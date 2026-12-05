import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { ValidationPipe } from '@nestjs/common';
import { NestExpressApplication } from '@nestjs/platform-express';
import { Logger } from 'nestjs-pino';
import cookieParser from 'cookie-parser'; // cookie-parser is a middleware that parses cookies attached to the client request object. It populates req.cookies with an object keyed by the cookie names. This is useful for handling authentication tokens, session IDs, and other data stored in cookies. By using cookie-parser, we can easily access and manage cookies in our NestJS application, especially when dealing with cross-origin requests where cookies are often used for maintaining user sessions.
import helmet from 'helmet'; // Helmet is a collection of middleware functions that help secure Express apps by setting various HTTP headers. It can help protect against common web vulnerabilities such as XSS, clickjacking, and MIME-sniffing attacks.
import express from 'express';
import { isSwaggerEnabled, setupSwagger, buildSwaggerConfig } from './core/swagger/swagger.config';
import { serverConfig, appConfig, swaggerConfig, redisConfig } from './core/config';
import { RedisIoAdapter } from './core/redis/redis-io.adapter';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { bufferLogs: true }); // bufferLogs: true ensures logs are written even when the app is not ready to handle requests, preventing important logs from being lost during startup
  app.useLogger(app.get(Logger));
  const server = app.get(serverConfig.KEY);
  const appCfg = app.get(appConfig.KEY);
  const swagger = app.get(swaggerConfig.KEY);
  const redisCfg = app.get(redisConfig.KEY);
  const isProduction = server.nodeEnv === 'production';

  app.enableCors({
    origin: server.corsOrigins.length > 0 ? server.corsOrigins : isProduction ? false : true, // if CORS_ORIGINS env var is set, use it; otherwise, if in production, disable CORS; if in development, allow all origins
    credentials: true, // allow cookies to be sent in CORS requests, useful when frontend and backend are on different domains/ports and you want to maintain sessions or authentication state via cookies
  });

  const swaggerEnabled = isSwaggerEnabled(server.nodeEnv, swagger.enabled);

  app.use(
    helmet({
      // Swagger UI relies on inline scripts/styles that default CSP blocks.
      contentSecurityPolicy: swaggerEnabled ? false : undefined,
    }),
  );
  app.use(cookieParser());

  app.use(
    express.json({
      limit: '1mb',
      // Preserve exact raw request bytes for cryptographic webhook signature
      // verification (e.g., PayOS / Phase 2 Stripe raw-body HMAC checks).
      verify: (req, _res, buf) => {
        (req as express.Request & { rawBody?: Buffer }).rawBody = buf;
      },
    }),
  );
  app.use(express.urlencoded({ extended: true, limit: '1mb' }));
  app.set('trust proxy', server.trustProxy); // set up trust proxy so that app can correctly identify client IP and protocol when behind a proxy, which is important for security and logging purposes
  app.setGlobalPrefix('api/v1');

  if (swaggerEnabled) {
    setupSwagger(
      app,
      buildSwaggerConfig({
        title: appCfg.name,
        description: appCfg.description,
        version: appCfg.version,
        servers: [`${appCfg.url || `http://localhost:${server.port}`}/api/v1`],
      }),
    );
  }
  app.enableShutdownHooks(); // enableShutdownHooks allows NestJS to listen for system shutdown events, performing cleanup tasks before the application stops

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true, // Strip properties not defined in the DTO
      forbidNonWhitelisted: true, // Reject requests with unknown properties
      transform: true, // Auto-transform payload types to match DTO declarations
    }),
  );

  if (!redisCfg.disableSocketAdapter) {
    const normalizedPrefix = (redisCfg.keyPrefix ?? '').trim().replace(/:+$/, '');
    const socketAdapterKey = normalizedPrefix ? `${normalizedPrefix}:socket.io` : 'socket.io';
    app.useWebSocketAdapter(
      new RedisIoAdapter(app, {
        key: socketAdapterKey,
        redisUrl: redisCfg.url,
        redisOptions: { keyPrefix: redisCfg.keyPrefix },
      }),
    );
  }

  await app.listen(server.port);
}
void bootstrap();
