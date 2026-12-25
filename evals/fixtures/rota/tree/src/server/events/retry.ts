export interface RetryPolicy {
  /** Total tries, including the first. */
  attempts: number;
  backoff: "none" | "fixed" | "exponential";
  /** Delay before the second try; later delays follow from `backoff`. */
  delayMs: number;
  /** Ceiling for exponential backoff. */
  maxDelayMs?: number;
}

export const NO_RETRY: RetryPolicy = { attempts: 1, backoff: "none", delayMs: 0 };

/** Three tries, half a second then a second apart. */
export const QUICK_RETRY: RetryPolicy = {
  attempts: 3,
  backoff: "exponential",
  delayMs: 500,
  maxDelayMs: 2_000,
};

/**
 * How long to wait before the given attempt (2 is the first retry). Attempt 1
 * never waits.
 */
export function delayBefore(policy: RetryPolicy, attempt: number): number {
  if (attempt <= 1) return 0;
  switch (policy.backoff) {
    case "none":
      return 0;
    case "fixed":
      return policy.delayMs;
    case "exponential": {
      const delay = policy.delayMs * 2 ** (attempt - 2);
      return policy.maxDelayMs === undefined ? delay : Math.min(delay, policy.maxDelayMs);
    }
  }
}

export function validatePolicy(policy: RetryPolicy): void {
  if (!Number.isInteger(policy.attempts) || policy.attempts < 1) {
    throw new RangeError("A retry policy needs at least one attempt");
  }
  if (policy.delayMs < 0 || (policy.maxDelayMs !== undefined && policy.maxDelayMs < policy.delayMs)) {
    throw new RangeError("Retry delays must be positive and the ceiling at least the first delay");
  }
}

export function sleep(ms: number): Promise<void> {
  return ms > 0 ? new Promise((resolve) => setTimeout(resolve, ms)) : Promise.resolve();
}
