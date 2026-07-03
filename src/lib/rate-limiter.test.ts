import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { SlidingWindowRateLimiter } from "./rate-limiter";

describe("SlidingWindowRateLimiter", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
  });
  afterEach(() => vi.useRealTimers());

  it("5 requests are allowed", () => {
    const rl = new SlidingWindowRateLimiter(5, 10);
    for (let i = 0; i < 5; i++) {
      expect(rl.allow("pranay").allowed).toBe(true);
    }
  });

  it("6th request is blocked", () => {
    const rl = new SlidingWindowRateLimiter(5, 10);
    for (let i = 0; i < 5; i++) rl.allow("pranay");
    const r = rl.allow("pranay");
    expect(r.allowed).toBe(false);
    expect(r.remaining).toBe(0);
    expect(r.retryAfter).toBeGreaterThan(0);
  });

  it("requests are allowed again after the window expires", () => {
    const rl = new SlidingWindowRateLimiter(5, 10);
    for (let i = 0; i < 5; i++) rl.allow("pranay");
    expect(rl.allow("pranay").allowed).toBe(false);
    // Advance two full windows so prev-window weight decays to 0
    vi.advanceTimersByTime(20_000);
    expect(rl.allow("pranay").allowed).toBe(true);
  });

  it("multiple clients do not affect each other's limits", () => {
    const rl = new SlidingWindowRateLimiter(2, 10);
    expect(rl.allow("pranay").allowed).toBe(true);
    expect(rl.allow("pranay").allowed).toBe(true);
    expect(rl.allow("pranay").allowed).toBe(false);
    // bob's quota is untouched
    expect(rl.allow("bob").allowed).toBe(true);
    expect(rl.allow("bob").allowed).toBe(true);
    expect(rl.allow("bob").allowed).toBe(false);
  });

  it("edge case: sliding weight partially allows into next window", () => {
    // limit=4, window=10s. Fill up in window 1, then advance 5s (50% weight).
    // Estimated ~= 4 * 0.5 + 0 = 2, so 2 more should be allowed before blocking.
    const rl = new SlidingWindowRateLimiter(4, 10);
    for (let i = 0; i < 4; i++) rl.allow("pranay");
    vi.advanceTimersByTime(10_000); // roll into new window, prev=4
    vi.advanceTimersByTime(5_000); // 50% into new window
    expect(rl.allow("pranay").allowed).toBe(true);
    expect(rl.allow("pranay").allowed).toBe(true);
    expect(rl.allow("pranay").allowed).toBe(false);
  });

  it("rejects invalid config", () => {
    expect(() => new SlidingWindowRateLimiter(0, 10)).toThrow();
    expect(() => new SlidingWindowRateLimiter(5, 0)).toThrow();
  });

  it("concurrency: 8 parallel requests for the same client → exactly 5 allowed, 3 blocked", async () => {
    // Node's event loop serialises the synchronous body of allow(), so even
    // when callers fire "at the same time" (Promise.all) the check-and-write
    // is atomic per client. Without that guarantee, all 8 could see count=0
    // and be admitted — the classic TOCTOU race the brief warns about.
    const rl = new SlidingWindowRateLimiter(5, 10);
    const results = await Promise.all(
      Array.from({ length: 8 }, () => Promise.resolve().then(() => rl.allow("pranay"))),
    );
    const allowed = results.filter((r) => r.allowed).length;
    expect(allowed).toBe(5);
    expect(results.filter((r) => !r.allowed).length).toBe(3);
  });
});