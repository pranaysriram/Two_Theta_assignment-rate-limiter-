import { SlidingWindowRateLimiter } from "./rate-limiter";

const LIMIT = Number(process.env.RATE_LIMIT_N ?? 5);
const WINDOW = Number(process.env.RATE_LIMIT_WINDOW_S ?? 10);

// Module-scope singleton so state persists across requests within the process.
export const limiter = new SlidingWindowRateLimiter(LIMIT, WINDOW);
export const CONFIG = { limit: LIMIT, windowSeconds: WINDOW };