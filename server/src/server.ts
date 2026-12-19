import http from 'node:http';
import { createApp } from './app.js';
import { connectDatabase, disconnectDatabase } from './configuration/database.js';
import { env } from './configuration/env.js';
import { connectRedis, disconnectRedis } from './configuration/redis.js';
import { closeMonitoringQueue } from './queues/monitoringQueue.js';
import { reconcileSchedules } from './services/schedulerService.js';
import { closeSocketServer, initSocketServer } from './sockets/socketServer.js';

const SHUTDOWN_TIMEOUT_MS = 10_000;

async function bootstrap(): Promise<void> {
  const dbStatus = await connectDatabase();
  const redisStatus = await connectRedis();

  if (dbStatus.connected && redisStatus.connected) {
    try {
      const reconciled = await reconcileSchedules();
      console.log(
        `[scheduler] Boot reconciliation complete (upserted=${reconciled.upserted}, removed=${reconciled.removed})`,
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown reconciliation error';
      console.error(`[scheduler] Boot reconciliation failed: ${message}`);
    }
  }

  const app = createApp();
  const server = http.createServer(app);
  initSocketServer(server);

  server.listen(env.port, () => {
    console.log(
      `[server] APIWatch Pro API running on http://localhost:${env.port} (${env.nodeEnv})`,
    );
  });

  let shuttingDown = false;

  const shutdown = (signal: NodeJS.Signals): void => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;

    console.log(`[server] Received ${signal}. Shutting down gracefully...`);

    const forceTimer = setTimeout(() => {
      console.error('[server] Graceful shutdown timed out. Forcing exit.');
      process.exit(1);
    }, SHUTDOWN_TIMEOUT_MS);
    forceTimer.unref();

    server.close(async (closeError) => {
      if (closeError) {
        console.error(`[server] Error closing HTTP server: ${closeError.message}`);
      }

      try {
        await closeSocketServer();
        await closeMonitoringQueue();
        await disconnectRedis();
        await disconnectDatabase();
        console.log('[server] Closed Socket.IO, queue, Redis, and MongoDB connections.');
      } catch (dbError) {
        const message = dbError instanceof Error ? dbError.message : 'Unknown error';
        console.error(`[server] Error during disconnect: ${message}`);
      } finally {
        clearTimeout(forceTimer);
        process.exit(closeError ? 1 : 0);
      }
    });
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

bootstrap().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : 'Unknown startup error';
  console.error(`[server] Fatal startup error: ${message}`);
  process.exit(1);
});
