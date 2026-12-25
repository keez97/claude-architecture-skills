import { logger } from './logger';
import { expireReservations } from './reservations';

const EXPIRY_INTERVAL_MS = 60_000;

let timer: NodeJS.Timeout | undefined;

async function runExpiry(): Promise<void> {
  try {
    const expired = await expireReservations();
    if (expired > 0) {
      logger.info('expired reservations', { count: expired });
    }
  } catch (err) {
    logger.error('reservation expiry failed', { error: err instanceof Error ? err.message : String(err) });
  }
}

export function startJobs(): void {
  timer = setInterval(() => void runExpiry(), EXPIRY_INTERVAL_MS);
  timer.unref();
}

export function stopJobs(): void {
  if (timer) {
    clearInterval(timer);
    timer = undefined;
  }
}
