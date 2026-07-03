/**
 * Sliding Window Counter Rate Limiter (TypeScript port).
 *
 * O(1) memory per client: two counters + a window start timestamp.
 * Approximates a sliding log by weighting the previous window's count
 * based on how far into the current window we are.
 */

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfter: number | null;
  limit: number;
  windowSeconds: number;
}

interface ClientState {
  prevWindowCount: number;
  currWindowCount: number;
  currWindowStart: number;
}

export class SlidingWindowRateLimiter {
  readonly limit: number;
  readonly windowSeconds: number;
  private clients = new Map<string, ClientState>();

  constructor(limit: number, windowSeconds: number) {
    if (limit <= 0 || windowSeconds <= 0) {
      throw new Error("limit and windowSeconds must be positive");
    }
    this.limit = limit;
    this.windowSeconds = windowSeconds;
  }

  private getState(clientId: string): ClientState {
    let s = this.clients.get(clientId);
    if (!s) {
      s = {
        prevWindowCount: 0,
        currWindowCount: 0,
        currWindowStart: Date.now() / 1000,
      };
      this.clients.set(clientId, s);
    }
    return s;
  }

  allow(clientId: string): RateLimitResult {
    const s = this.getState(clientId);
    const now = Date.now() / 1000;
    let elapsed = now - s.currWindowStart;

    if (elapsed >= this.windowSeconds) {
      const windowsElapsed = Math.floor(elapsed / this.windowSeconds);
      if (windowsElapsed === 1) {
        s.prevWindowCount = s.currWindowCount;
      } else {
        s.prevWindowCount = 0;
      }
      s.currWindowCount = 0;
      s.currWindowStart += windowsElapsed * this.windowSeconds;
      elapsed = now - s.currWindowStart;
    }

    const weightPrev = Math.max(
      0,
      (this.windowSeconds - elapsed) / this.windowSeconds,
    );
    const estimated = s.prevWindowCount * weightPrev + s.currWindowCount;

    if (estimated < this.limit) {
      s.currWindowCount += 1;
      const remaining = Math.max(0, this.limit - Math.floor(estimated) - 1);
      return {
        allowed: true,
        remaining,
        retryAfter: null,
        limit: this.limit,
        windowSeconds: this.windowSeconds,
      };
    }

    const retryAfter = Math.round((this.windowSeconds - elapsed) * 1000) / 1000;
    return {
      allowed: false,
      remaining: 0,
      retryAfter,
      limit: this.limit,
      windowSeconds: this.windowSeconds,
    };
  }

  reset(clientId?: string) {
    if (clientId) this.clients.delete(clientId);
    else this.clients.clear();
  }
}