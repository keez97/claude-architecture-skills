import { randomUUID } from "node:crypto";

import { delayBefore, NO_RETRY, sleep, validatePolicy, type RetryPolicy } from "./retry";
import type {
  DeadLetterHook,
  DeliveryContext,
  DeliveryResult,
  EventEnvelope,
  EventMap,
  EventName,
  Handler,
  Middleware,
  PublishResult,
  SubscribeOptions,
} from "./types";

interface Subscription<N extends EventName = EventName> {
  name: string;
  handler: Handler<N>;
  retry: RetryPolicy;
  onDeadLetter?: DeadLetterHook;
}

export interface EventBusOptions {
  /** Called when a handler has failed every attempt and has no hook of its own. */
  onDeadLetter?: DeadLetterHook;
  /** Replaces the wait between retries; tests pass a function that returns at once. */
  wait?: (ms: number) => Promise<void>;
}

/**
 * An in-process publish/subscribe bus.
 *
 * `publish` delivers the event to each subscriber in the order they were
 * registered and resolves when all of them have finished. Each delivery runs
 * through the middleware chain. A handler that throws is retried according to
 * its policy; when every attempt has failed the event goes to the dead-letter
 * hook and the remaining subscribers still receive it. `publish` itself never
 * rejects because of a handler.
 */
export class EventBus {
  private readonly subscriptions = new Map<EventName, Subscription[]>();
  private readonly middleware: Middleware[] = [];
  private readonly wait: (ms: number) => Promise<void>;
  private readonly defaultDeadLetter?: DeadLetterHook;

  constructor(options: EventBusOptions = {}) {
    this.wait = options.wait ?? sleep;
    this.defaultDeadLetter = options.onDeadLetter;
  }

  /** Adds middleware. The first added is the outermost. */
  use(middleware: Middleware): this {
    this.middleware.push(middleware);
    return this;
  }

  /** Registers a handler and returns a function that removes it again. */
  subscribe<N extends EventName>(name: N, handler: Handler<N>, options: SubscribeOptions): () => void {
    const retry = options.retry ?? NO_RETRY;
    validatePolicy(retry);

    const list = this.subscriptions.get(name) ?? [];
    if (list.some((subscription) => subscription.name === options.name)) {
      throw new Error(`A handler named "${options.name}" is already subscribed to ${name}`);
    }
    const subscription: Subscription<N> = {
      name: options.name,
      handler,
      retry,
      onDeadLetter: options.onDeadLetter,
    };
    list.push(subscription as unknown as Subscription);
    this.subscriptions.set(name, list);

    return () => {
      const current = this.subscriptions.get(name) ?? [];
      this.subscriptions.set(
        name,
        current.filter((candidate) => candidate.name !== options.name),
      );
    };
  }

  /** Names of the handlers subscribed to an event, in delivery order. */
  handlersFor(name: EventName): string[] {
    return (this.subscriptions.get(name) ?? []).map((subscription) => subscription.name);
  }

  async publish<N extends EventName>(name: N, payload: EventMap[N]): Promise<PublishResult> {
    const event: EventEnvelope<N> = {
      id: randomUUID(),
      name,
      payload,
      occurredAt: new Date(),
    };

    const deliveries: DeliveryResult[] = [];
    for (const subscription of this.subscriptions.get(name) ?? []) {
      deliveries.push(await this.deliver(event as EventEnvelope, subscription));
    }
    return { eventId: event.id, deliveries };
  }

  private async deliver(event: EventEnvelope, subscription: Subscription): Promise<DeliveryResult> {
    let lastError: unknown;

    for (let attempt = 1; attempt <= subscription.retry.attempts; attempt += 1) {
      await this.wait(delayBefore(subscription.retry, attempt));
      try {
        await this.runChain(event, { handler: subscription.name, attempt }, subscription.handler);
        return { handler: subscription.name, ok: true, attempts: attempt };
      } catch (error) {
        lastError = error;
      }
    }

    const hook = subscription.onDeadLetter ?? this.defaultDeadLetter;
    if (hook) {
      try {
        await hook({
          event,
          handler: subscription.name,
          attempts: subscription.retry.attempts,
          error: lastError,
        });
      } catch {
        // A failing hook must not stop the other subscribers.
      }
    }
    return {
      handler: subscription.name,
      ok: false,
      attempts: subscription.retry.attempts,
      error: lastError,
    };
  }

  private runChain(
    event: EventEnvelope,
    context: DeliveryContext,
    handler: Handler<EventName>,
  ): Promise<void> {
    const chain = this.middleware;
    const step = (index: number): Promise<void> => {
      const middleware = chain[index];
      if (!middleware) {
        return Promise.resolve(handler(event));
      }
      let called = false;
      return middleware(event, context, () => {
        if (called) {
          return Promise.reject(new Error("Middleware called next() more than once"));
        }
        called = true;
        return step(index + 1);
      });
    };
    return step(0);
  }
}
