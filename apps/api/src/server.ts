import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildApp } from './app.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const { app, sandboxes, hub } = await buildApp({
  logger: true,
  webDir: path.resolve(here, '../../web/dist'),
  devOrigin: process.env.NODE_ENV === 'production' ? undefined : (process.env.DEV_WEB_ORIGIN ?? 'http://localhost:5173'),
});

hub.start();

const TICK_SEC = 5;
setInterval(() => sandboxes.tick(TICK_SEC), TICK_SEC * 1000).unref();

app.listen({ port: Number(process.env.PORT ?? 3000), host: process.env.HOST ?? '0.0.0.0' }).catch((e) => {
  app.log.error(e);
  process.exit(1);
});
