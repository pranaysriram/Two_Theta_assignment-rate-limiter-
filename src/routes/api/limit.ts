import { createFileRoute } from "@tanstack/react-router";
import { limiter, CONFIG } from "@/lib/limiter.server";

function decide(clientId: string) {
  const r = limiter.allow(clientId);
  const headers: Record<string, string> = {
    "X-RateLimit-Limit": String(r.limit),
    "X-RateLimit-Remaining": String(r.remaining),
    "X-RateLimit-Window": String(r.windowSeconds),
    "Content-Type": "application/json",
  };
  if (!r.allowed && r.retryAfter != null) {
    headers["Retry-After"] = String(Math.ceil(r.retryAfter));
  }
  return new Response(
    JSON.stringify({ ...r, clientId, timestamp: Date.now() }),
    { status: r.allowed ? 200 : 429, headers },
  );
}

function resolveClientId(request: Request, explicit?: string | null): string {
  if (explicit && explicit.trim()) return explicit.trim().slice(0, 64);
  const fwd = request.headers.get("x-forwarded-for");
  if (fwd) return fwd.split(",")[0]!.trim();
  return "anonymous";
}

export const Route = createFileRoute("/api/limit")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const url = new URL(request.url);
        const clientId = resolveClientId(request, url.searchParams.get("clientId"));
        return decide(clientId);
      },
      POST: async ({ request }) => {
        let bodyClientId: string | undefined;
        try {
          const body = (await request.json()) as { clientId?: string };
          bodyClientId = body?.clientId;
        } catch {
          // no/invalid body — fall back to header/IP
        }
        const clientId = resolveClientId(request, bodyClientId ?? null);
        return decide(clientId);
      },
      OPTIONS: async () =>
        new Response(null, {
          status: 204,
          headers: {
            "X-RateLimit-Limit": String(CONFIG.limit),
            "X-RateLimit-Window": String(CONFIG.windowSeconds),
          },
        }),
    },
  },
});