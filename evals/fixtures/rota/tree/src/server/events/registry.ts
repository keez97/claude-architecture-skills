import { onRotaPublished } from "@/server/notifications/on-rota-published";
import { onTimesheetsApproved } from "@/server/notifications/on-timesheets-approved";

import type { EventBus } from "./bus";
import type { EventName, Handler, SubscribeOptions } from "./types";

interface Registration<N extends EventName = EventName> {
  event: N;
  handler: Handler<N>;
  options: SubscribeOptions;
}

function register<N extends EventName>(
  event: N,
  handler: Handler<N>,
  options: SubscribeOptions,
): Registration {
  return { event, handler, options } as unknown as Registration;
}

/**
 * Every subscriber in the application. This list is the one place to look to
 * see what happens when an event is raised.
 */
export const registrations: Registration[] = [
  register("rota.published", onRotaPublished, { name: "notify-staff-of-rota" }),
  register("timesheets.approved", onTimesheetsApproved, { name: "notify-staff-of-approval" }),
];

/** Subscribes everything in `registrations` to the bus. */
export function registerSubscribers(bus: EventBus): void {
  for (const registration of registrations) {
    bus.subscribe(registration.event, registration.handler, registration.options);
  }
}

/** The events each handler listens to, for diagnostics. */
export function describeRegistrations(): { event: EventName; handler: string }[] {
  return registrations.map((registration) => ({
    event: registration.event,
    handler: registration.options.name,
  }));
}
