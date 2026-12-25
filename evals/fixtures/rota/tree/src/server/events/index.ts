import { logger } from "@/lib/logger";

import { EventBus } from "./bus";
import { logging, timing } from "./middleware";
import { registerSubscribers } from "./registry";
import type { EventMap, EventName, PublishResult } from "./types";

/** Handlers slower than this are logged with a warning. */
const SLOW_HANDLER_MS = 3_000;

let bus: EventBus | undefined;

/**
 * The application's bus, created and wired up on first use so that importing
 * this module from a route does not pull in every subscriber at build time.
 */
function getBus(): EventBus {
  if (!bus) {
    bus = new EventBus({
      onDeadLetter: (letter) => {
        logger.error("event.dead_letter", {
          eventId: letter.event.id,
          event: letter.event.name,
          handler: letter.handler,
          attempts: letter.attempts,
          error: letter.error,
        });
      },
    });
    bus.use(logging(logger)).use(timing(logger, SLOW_HANDLER_MS));
    registerSubscribers(bus);
  }
  return bus;
}

/** Raises an event and waits for its subscribers to finish. */
export function publish<N extends EventName>(name: N, payload: EventMap[N]): Promise<PublishResult> {
  return getBus().publish(name, payload);
}

export type { EventEnvelope, EventMap, EventName, Handler, PublishResult } from "./types";
