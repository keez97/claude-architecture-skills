import type { Logger } from "@/lib/logger";

import type { EventName, Middleware } from "./types";

/** Logs the start of each delivery and how it ended. */
export function logging(logger: Logger): Middleware {
  return async (event, context, next) => {
    const fields = {
      eventId: event.id,
      event: event.name,
      handler: context.handler,
      attempt: context.attempt,
    };
    logger.debug("event.delivering", fields);
    try {
      await next();
      logger.info("event.delivered", fields);
    } catch (error) {
      logger.error("event.handler_failed", { ...fields, error });
      throw error;
    }
  };
}

/** Warns when a handler takes longer than `thresholdMs`. */
export function timing(logger: Logger, thresholdMs: number, now: () => number = Date.now): Middleware {
  return async (event, context, next) => {
    const started = now();
    try {
      await next();
    } finally {
      const elapsed = now() - started;
      if (elapsed > thresholdMs) {
        logger.warn("event.handler_slow", {
          eventId: event.id,
          event: event.name,
          handler: context.handler,
          elapsedMs: elapsed,
        });
      }
    }
  };
}

/** Passes only the named events to `middleware`; others go straight through. */
export function only(names: EventName[], middleware: Middleware): Middleware {
  return (event, context, next) =>
    names.includes(event.name) ? middleware(event, context, next) : next();
}

/** Counts deliveries per event name, for the health endpoint and tests. */
export function counting(counts: Map<EventName, number>): Middleware {
  return async (event, _context, next) => {
    counts.set(event.name, (counts.get(event.name) ?? 0) + 1);
    await next();
  };
}
