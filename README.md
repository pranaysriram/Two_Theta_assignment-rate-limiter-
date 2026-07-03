# Rate Limiter — Take-Home

A per-client rate limiter built as a TanStack Start app: a typed core library
(`src/lib/rate-limiter.ts`), a public HTTP endpoint (`GET|POST /api/limit`)
that returns `200` / `429` with standard headers, and a small dashboard UI
for visualising allow/block decisions.

## Algorithm — Sliding Window Counter (and why)

I chose the **sliding window counter**. It keeps two integers per client
(previous-window count, current-window count) plus a window-start timestamp,
and approximates a true sliding log by weighting the previous window based
on how far we are into the current one:

```
estimated = prev * ((windowSeconds - elapsed) / windowSeconds) + curr
allowed   = estimated < limit
```

### Trade-offs vs the alternatives

| Algorithm | Memory / client | Accuracy at window edges | Notes |
|---|---|---|---|
| Fixed window | O(1) | Bad — allows 2×limit at the boundary | Simplest, but the boundary burst is a real problem. |
| Sliding window log | O(N) | Exact | Stores a timestamp per request — unbounded memory under load. |
| **Sliding window counter (chosen)** | **O(1)** | **Very close to exact** | Boundary burst bounded to ~2×limit only if the previous window was fully saturated. |
| Token bucket | O(1) | Exact, allows bursts up to bucket size | Great when you want to permit bursts; slightly less intuitive for "N per T". |

The counter gives O(1) memory, no per-request allocation, and a smooth
recovery curve, at the cost of a small approximation error. For the stated
goal ("N requests per T seconds") that's the right point on the curve.

## Public API

```
GET  /api/limit?clientId=pranay
POST /api/limit           { "clientId": "pranay" }
```

Response headers on every call:

- `X-RateLimit-Limit` — configured N
- `X-RateLimit-Remaining` — remaining slots in the current window
- `X-RateLimit-Window` — configured T (seconds)
- `Retry-After` — seconds until the next slot is available (**429 only**)

Status is `200` when allowed and `429 Too Many Requests` when blocked. If
no `clientId` is provided the endpoint falls back to `x-forwarded-for`,
then `"anonymous"`.

Configure via env: `RATE_LIMIT_N` (default `5`), `RATE_LIMIT_WINDOW_S`
(default `10`).

## Dashboard

Visit the root route `/` to:

- Fire custom bursts against any `clientId`
- Run the sample scenario from the brief (8 requests, wait, 2 requests)
- Inspect per-client allow / block history
- Reset all rate-limiter state

## Sample scenario (from the brief)

Config `N=5, T=10s`, client `pranay` fires **8** requests in the first 3s,
waits **10s**, then fires **2** more:

- Requests 1–5: **allowed** (`remaining` counts down 4 → 0)
- Requests 6–8: **blocked** (`Retry-After` ≈ 7s)
- After the 10s wait, requests 9–10: **allowed** (previous-window weight has
  fully decayed to 0, current-window count starts at 0)

The dashboard's **Run Scenario** button replays this exact sequence.

## Concurrency

`SlidingWindowRateLimiter.allow()` is fully synchronous — read state,
decide, write state — with no `await` between the check and the update. In
a single Node/worker process JavaScript's run-to-completion model makes
every call **atomic per client**: two "simultaneous" requests for the same
`clientId` are actually serialised on the event loop, so there is no
check-then-act race and the counter can never be decremented twice for the
same allow.

> Concretely: fire 8 parallel `allow("pranay")` calls with `Promise.all` and
> you get exactly 5 allowed + 3 blocked — never 8 allowed. This is covered
> by the `concurrency: 8 parallel requests…` test in
> `src/lib/rate-limiter.test.ts`.

If `allow()` ever grew an `await` between the read and the write (e.g. a
Redis round-trip), that atomicity would disappear and I'd need either a
per-client async mutex around the critical section or an atomic backend
primitive — a Redis Lua script, or a Cloudflare Durable Object whose
single-threaded execution replaces the event-loop guarantee.

That guarantee only holds **inside one process**. In a multi-instance
deployment (multiple pods, or edge workers where each request may hit a
different isolate) each instance keeps its own `Map`, so a client can
effectively get `N × instances` requests per window. Fixing that means
moving state off-process:

- **Redis** with `INCR` + `EXPIRE` (or a small Lua script for atomic
  compare-and-increment) is the standard answer.
- On Cloudflare specifically, a **Durable Object** keyed by `clientId`
  gives serialised access to the counters without a separate datastore.

The `SlidingWindowRateLimiter` class was written so the storage backend is
the only thing that has to change — the algorithm is unchanged.

## Edge cases considered

1. **Clock jumps / multi-window idle.** If more than one window has passed
   since the last request, `prev` is reset to `0` (not carried) and the
   window start advances by whole windows — otherwise an idle client could
   inherit stale counts from minutes ago.
2. **Boundary bursts.** With a fixed window a client can send `2×N`
   requests across the boundary. The counter's weighted average caps that
   to `~N` over any T-second span in the common case.
3. **First request must always be allowed for a fresh client.** State is
   lazily initialised on first `allow()`, so `estimated` starts at 0.
4. **Missing client id.** The HTTP route falls back to `x-forwarded-for`
   and finally to `"anonymous"` — it never throws.
5. **Invalid config.** The constructor rejects `limit <= 0` or
   `windowSeconds <= 0` at boot instead of returning nonsense at runtime.

## Tests

`src/lib/rate-limiter.test.ts` — run with `bunx vitest run`:

- allows requests under the limit
- blocks requests over the limit
- recovers after the window elapses
- isolates one client's quota from another
- sliding weight partially allows into the next window (edge case)
- rejects invalid config

Test the HTTP endpoint with:

```bash
# set N=5, T=10 (defaults)
curl -i "http://localhost:8080/api/limit?clientId=pranay"
```

## What I'd do differently with more time

- **Shared state** for horizontal scale — Redis or a Durable Object per
  client, behind the same `allow()` interface.
- **Per-route / per-tier limits** — a config layer that maps route + auth
  tier to `(N, T)` instead of one global limit.
- **Metrics** — Prometheus counters for allowed/blocked per client, and
  histograms for `retryAfter` to catch misconfigured limits.
- **Adaptive limits** — raise the ceiling when upstream latency is healthy,
  lower it under load, so the limiter also serves as a crude circuit
  breaker.
- **Token bucket variant** behind the same interface, so callers can pick
  "smooth" (counter) vs "bursty" (bucket) per route.

## Credits

Developed by [PranaySriram](https://www.linkedin.com/in/sriram-pranay-kumar/).
