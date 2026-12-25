import express from 'express';
import { ping, pool } from './db';
import { adminAuth, errorHandler, requestLogger, routeNotFound } from './http';
import { logger } from './logger';
import { adminRouter } from './routes/admin';
import { categoriesRouter } from './routes/categories';
import { productsRouter } from './routes/products';

const port = Number(process.env.PORT ?? 4001);

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '100kb' }));
app.use(requestLogger);

app.get('/health', async (_req, res) => {
  const database = await ping();
  res.status(database ? 200 : 503).json({ service: 'catalog', database });
});

app.use('/api/catalog/categories', categoriesRouter);
app.use('/api/catalog/admin', adminAuth, adminRouter);
app.use('/api/catalog/products', productsRouter);

app.use(routeNotFound);
app.use(errorHandler);

const server = app.listen(port, () => {
  logger.info('catalog service listening', { port });
});

function shutdown(signal: string): void {
  logger.info('shutting down', { signal });
  server.close(() => {
    pool.end().finally(() => process.exit(0));
  });
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
