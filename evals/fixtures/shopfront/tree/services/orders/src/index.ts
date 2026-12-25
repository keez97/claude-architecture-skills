import express from 'express';
import { ping, pool } from './db';
import { adminAuth, errorHandler, requestLogger, routeNotFound } from './http';
import { logger } from './logger';
import { checkoutRouter } from './routes/checkout';
import { adminOrdersRouter, ordersRouter } from './routes/orders';

const port = Number(process.env.PORT ?? 4002);

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '100kb' }));
app.use(requestLogger);

app.get('/health', async (_req, res) => {
  const database = await ping();
  res.status(database ? 200 : 503).json({ service: 'orders', database });
});

app.use('/api/orders/checkout', checkoutRouter);
app.use('/api/orders/admin', adminAuth, adminOrdersRouter);
app.use('/api/orders', ordersRouter);

app.use(routeNotFound);
app.use(errorHandler);

const server = app.listen(port, () => {
  logger.info('orders service listening', { port });
});

function shutdown(signal: string): void {
  logger.info('shutting down', { signal });
  server.close(() => {
    pool.end().finally(() => process.exit(0));
  });
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
