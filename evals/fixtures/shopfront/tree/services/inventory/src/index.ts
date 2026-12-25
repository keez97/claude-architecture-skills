import express from 'express';
import { ping, pool } from './db';
import { adminAuth, errorHandler, requestLogger, routeNotFound } from './http';
import { startJobs, stopJobs } from './jobs';
import { logger } from './logger';
import { adminRouter } from './routes/admin';
import { reservationsRouter } from './routes/reservations';
import { stockRouter } from './routes/stock';

const port = Number(process.env.PORT ?? 4003);

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '100kb' }));
app.use(requestLogger);

app.get('/health', async (_req, res) => {
  const database = await ping();
  res.status(database ? 200 : 503).json({ service: 'inventory', database });
});

app.use('/api/inventory/stock', stockRouter);
app.use('/api/inventory/reservations', adminAuth, reservationsRouter);
app.use('/api/inventory/admin', adminAuth, adminRouter);

app.use(routeNotFound);
app.use(errorHandler);

const server = app.listen(port, () => {
  logger.info('inventory service listening', { port });
  startJobs();
});

function shutdown(signal: string): void {
  logger.info('shutting down', { signal });
  stopJobs();
  server.close(() => {
    pool.end().finally(() => process.exit(0));
  });
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
