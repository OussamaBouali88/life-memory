import app from './app.js';
import { env } from './config/env.js';
import { logger } from './lib/logger.js';

app.listen(env.PORT, env.HOST, () => {
  logger.info('server_started', {
    host: env.HOST,
    port: env.PORT,
    environment: env.NODE_ENV,
  });
});
