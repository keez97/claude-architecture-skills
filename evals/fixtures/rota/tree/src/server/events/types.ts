import type { RetryPolicy } from "./retry";

/**
 * Every event the application raises, with its payload. Add an entry here
 * and the bus, subscribers and publishers are all typed from it.
 */
export interface EventMap {
  /** A manager published (or re-published) a week of the rota. */
  "rota.published": {
    venueId: string;
    weekStart: string;
    publishedBy: string;
  };
  /** A manager approved one person's timesheet entries for a period. */
  "timesheets.approved": {
    venueId: string;
    memberId: string;
    timesheetIds: string[];
    periodStart: string;
    periodEnd: string;
    approvedBy: string;
  };
}

export type EventName = keyof EventMap;

export interface EventEnvelope<N extends EventName = EventName> {
  /** Unique per publish; the same across retries of one handler. */
  id: string;
  name: N;
  payload: EventMap[N];
  occurredAt: Date;
}

export type Handler<N extends EventName> = (event: EventEnvelope<N>) => Promise<void> | void;

export interface DeliveryContext {
  /** Name the handler was registered under. */
  handler: string;
  /** 1 for the first try. */
  attempt: number;
}

/**
 * Wraps every delivery of an event to a handler. Call `next` to continue down
 * the chain to the handler itself.
 */
export type Middleware = (
  event: EventEnvelope,
  context: DeliveryContext,
  next: () => Promise<void>,
) => Promise<void>;

export interface DeadLetter {
  event: EventEnvelope;
  handler: string;
  attempts: number;
  error: unknown;
}

export type DeadLetterHook = (letter: DeadLetter) => Promise<void> | void;

export interface SubscribeOptions {
  /** Identifies the handler in logs and results. */
  name: string;
  /** How failed deliveries are retried. Defaults to no retry. */
  retry?: RetryPolicy;
  /** Called with the event when every attempt has failed. */
  onDeadLetter?: DeadLetterHook;
}

export interface DeliveryResult {
  handler: string;
  ok: boolean;
  attempts: number;
  error?: unknown;
}

export interface PublishResult {
  eventId: string;
  deliveries: DeliveryResult[];
}
