import { describe, expect, it, vi } from "vitest";

import { EventBus } from "./bus";
import { logging, timing } from "./middleware";
import { QUICK_RETRY } from "./retry";
import type { DeadLetter, Middleware } from "./types";

const payload = { venueId: "v1", weekStart: "2025-03-10", publishedBy: "u1" };

function quietLogger() {
  return { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };
}

function instantBus(options: ConstructorParameters<typeof EventBus>[0] = {}) {
  return new EventBus({ wait: () => Promise.resolve(), ...options });
}

describe("EventBus delivery", () => {
  it("delivers an event to its subscriber with an envelope", async () => {
    const bus = instantBus();
    const handler = vi.fn();
    bus.subscribe("rota.published", handler, { name: "a" });

    const result = await bus.publish("rota.published", payload);

    expect(handler).toHaveBeenCalledTimes(1);
    const event = handler.mock.calls[0]![0];
    expect(event.name).toBe("rota.published");
    expect(event.payload).toEqual(payload);
    expect(event.id).toBe(result.eventId);
    expect(result.deliveries).toEqual([{ handler: "a", ok: true, attempts: 1 }]);
  });

  it("delivers in subscription order and only to the event's subscribers", async () => {
    const bus = instantBus();
    const order: string[] = [];
    bus.subscribe("rota.published", () => void order.push("first"), { name: "first" });
    bus.subscribe("rota.published", () => void order.push("second"), { name: "second" });
    bus.subscribe("timesheets.approved", () => void order.push("other"), { name: "other" });

    await bus.publish("rota.published", payload);

    expect(order).toEqual(["first", "second"]);
    expect(bus.handlersFor("rota.published")).toEqual(["first", "second"]);
  });

  it("resolves with no deliveries when nobody is subscribed", async () => {
    const result = await instantBus().publish("rota.published", payload);
    expect(result.deliveries).toEqual([]);
  });

  it("waits for asynchronous handlers", async () => {
    const bus = instantBus();
    let finished = false;
    bus.subscribe(
      "rota.published",
      async () => {
        await new Promise((resolve) => setTimeout(resolve, 5));
        finished = true;
      },
      { name: "slow" },
    );
    await bus.publish("rota.published", payload);
    expect(finished).toBe(true);
  });

  it("refuses two handlers with one name on the same event", () => {
    const bus = instantBus();
    bus.subscribe("rota.published", () => {}, { name: "a" });
    expect(() => bus.subscribe("rota.published", () => {}, { name: "a" })).toThrow(/already subscribed/);
  });

  it("stops delivering after unsubscribe", async () => {
    const bus = instantBus();
    const handler = vi.fn();
    const unsubscribe = bus.subscribe("rota.published", handler, { name: "a" });
    unsubscribe();
    await bus.publish("rota.published", payload);
    expect(handler).not.toHaveBeenCalled();
  });
});

describe("EventBus failures", () => {
  it("reports a failed handler and still delivers to the next", async () => {
    const bus = instantBus();
    const second = vi.fn();
    const failure = new Error("boom");
    bus.subscribe(
      "rota.published",
      () => {
        throw failure;
      },
      { name: "first" },
    );
    bus.subscribe("rota.published", second, { name: "second" });

    const result = await bus.publish("rota.published", payload);

    expect(result.deliveries).toEqual([
      { handler: "first", ok: false, attempts: 1, error: failure },
      { handler: "second", ok: true, attempts: 1 },
    ]);
    expect(second).toHaveBeenCalled();
  });

  it("retries according to the policy and reports the attempt that succeeded", async () => {
    const waits: number[] = [];
    const bus = new EventBus({ wait: async (ms) => void waits.push(ms) });
    let calls = 0;
    bus.subscribe(
      "rota.published",
      () => {
        calls += 1;
        if (calls < 3) throw new Error("not this time");
      },
      { name: "flaky", retry: QUICK_RETRY },
    );

    const result = await bus.publish("rota.published", payload);

    expect(result.deliveries).toEqual([{ handler: "flaky", ok: true, attempts: 3 }]);
    expect(waits).toEqual([0, 500, 1_000]);
  });

  it("sends the event to the handler's dead-letter hook when attempts run out", async () => {
    const letters: DeadLetter[] = [];
    const bus = instantBus();
    bus.subscribe(
      "rota.published",
      () => {
        throw new Error("always");
      },
      { name: "doomed", retry: { attempts: 2, backoff: "fixed", delayMs: 10 }, onDeadLetter: (l) => void letters.push(l) },
    );

    await bus.publish("rota.published", payload);

    expect(letters).toHaveLength(1);
    expect(letters[0]).toMatchObject({ handler: "doomed", attempts: 2 });
    expect(letters[0]!.event.payload).toEqual(payload);
  });

  it("falls back to the bus's dead-letter hook", async () => {
    const hook = vi.fn();
    const bus = instantBus({ onDeadLetter: hook });
    bus.subscribe(
      "rota.published",
      () => {
        throw new Error("always");
      },
      { name: "doomed" },
    );
    await bus.publish("rota.published", payload);
    expect(hook).toHaveBeenCalledTimes(1);
  });
});

describe("middleware", () => {
  it("runs outermost first and unwinds in reverse", async () => {
    const trace: string[] = [];
    const tracer =
      (label: string): Middleware =>
      async (_event, _context, next) => {
        trace.push(`${label}:in`);
        await next();
        trace.push(`${label}:out`);
      };
    const bus = instantBus().use(tracer("outer")).use(tracer("inner"));
    bus.subscribe("rota.published", () => void trace.push("handler"), { name: "a" });

    await bus.publish("rota.published", payload);

    expect(trace).toEqual(["outer:in", "inner:in", "handler", "inner:out", "outer:out"]);
  });

  it("fails the delivery when middleware calls next twice", async () => {
    const bus = instantBus().use(async (_event, _context, next) => {
      await next();
      await next();
    });
    bus.subscribe("rota.published", () => {}, { name: "a" });
    const result = await bus.publish("rota.published", payload);
    expect(result.deliveries[0]!.ok).toBe(false);
  });

  it("logs deliveries and failures", async () => {
    const logger = quietLogger();
    const bus = instantBus().use(logging(logger));
    bus.subscribe("rota.published", () => {}, { name: "fine" });
    bus.subscribe(
      "rota.published",
      () => {
        throw new Error("boom");
      },
      { name: "failing" },
    );
    await bus.publish("rota.published", payload);
    expect(logger.info).toHaveBeenCalledWith("event.delivered", expect.objectContaining({ handler: "fine" }));
    expect(logger.error).toHaveBeenCalledWith(
      "event.handler_failed",
      expect.objectContaining({ handler: "failing" }),
    );
  });

  it("warns about handlers slower than the threshold", async () => {
    const logger = quietLogger();
    const clock = [0, 50, 100, 5_000];
    const bus = instantBus().use(timing(logger, 1_000, () => clock.shift() ?? 0));
    bus.subscribe("rota.published", () => {}, { name: "quick" });
    bus.subscribe("rota.published", () => {}, { name: "slow" });
    await bus.publish("rota.published", payload);
    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledWith("event.handler_slow", expect.objectContaining({ handler: "slow" }));
  });
});
