import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState, useMemo } from "react";
import { getConfig, requestSlot, resetLimiter } from "@/lib/limiter.functions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/")({
  component: Dashboard,
});

interface LogEntry {
  id: number;
  clientId: string;
  allowed: boolean;
  remaining: number;
  retryAfter: number | null;
  timestamp: number;
}

let logSeq = 0;

function Dashboard() {
  const getConfigFn = useServerFn(getConfig);
  const requestFn = useServerFn(requestSlot);
  const resetFn = useServerFn(resetLimiter);

  const { data: config } = useQuery({
    queryKey: ["rl-config"],
    queryFn: () => getConfigFn({}),
  });

  const [clientId, setClientId] = useState("pranay");
  const [burstCount, setBurstCount] = useState(8);
  const [logs, setLogs] = useState<Record<string, LogEntry[]>>({});

  const requestMutation = useMutation({
    mutationFn: (id: string) => requestFn({ data: { clientId: id } }),
    onSuccess: (r) => {
      setLogs((prev) => {
        const entry: LogEntry = {
          id: ++logSeq,
          clientId: r.clientId,
          allowed: r.allowed,
          remaining: r.remaining,
          retryAfter: r.retryAfter,
          timestamp: r.timestamp,
        };
        return {
          ...prev,
          [r.clientId]: [entry, ...(prev[r.clientId] ?? [])].slice(0, 60),
        };
      });
    },
  });

  const fireBurst = async () => {
    const id = clientId.trim();
    if (!id) return;
    for (let i = 0; i < burstCount; i++) {
      await requestMutation.mutateAsync(id);
    }
  };

  const runScenario = async () => {
    setClientId("pranay");
    // Per the brief: 8 requests, wait one full window, then 2 more.
    for (let i = 0; i < 8; i++) await requestMutation.mutateAsync("pranay");
    const waitMs = ((config?.windowSeconds ?? 10) + 1) * 1000;
    await new Promise((resolve) => setTimeout(resolve, waitMs));
    for (let i = 0; i < 2; i++) await requestMutation.mutateAsync("pranay");
  };

  const clearAll = async () => {
    await resetFn({ data: {} });
    setLogs({});
  };

  const clients = useMemo(() => Object.keys(logs), [logs]);

  return (
    <div className="min-h-screen bg-background text-foreground font-sans">
      <div className="mx-auto max-w-5xl px-6 py-10 md:px-10 md:py-14">
        <header className="mb-8">
          <div className="flex items-center gap-2 mb-2">
            <div className="h-2 w-2 rounded-full bg-primary shadow-[0_0_12px_var(--primary)]" />
            <span className="text-xs uppercase tracking-widest text-muted-foreground font-mono">
              Sliding Window Counter
            </span>
          </div>
          <h1 className="text-3xl md:text-4xl font-bold tracking-tight">
            Rate Limiter Dashboard
          </h1>
          <p className="mt-2 text-sm text-muted-foreground">
            {config
              ? `Limit: ${config.limit} requests / ${config.windowSeconds}s per client`
              : "Loading config…"}
          </p>
        </header>

        <section className="rounded-xl border border-border bg-card p-5 mb-8 shadow-lg shadow-black/20">
          <div className="flex flex-wrap items-end gap-3">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="client" className="text-xs text-muted-foreground">
                Client ID
              </Label>
              <Input
                id="client"
                value={clientId}
                onChange={(e) => setClientId(e.target.value)}
                placeholder="pranay"
                className="w-48 font-mono"
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="burst" className="text-xs text-muted-foreground">
                Burst size
              </Label>
              <Input
                id="burst"
                type="number"
                min={1}
                max={50}
                value={burstCount}
                onChange={(e) => setBurstCount(Number(e.target.value) || 1)}
                className="w-24 font-mono"
              />
            </div>
            <div className="flex gap-2 ml-auto">
              <Button onClick={fireBurst} disabled={requestMutation.isPending}>
                Fire Burst
              </Button>
              <Button variant="secondary" onClick={runScenario}>
                Run Scenario
              </Button>
              <Button variant="ghost" onClick={clearAll}>
                Reset
              </Button>
            </div>
          </div>
        </section>

        <section className="space-y-4">
          {clients.length === 0 && (
            <div className="rounded-xl border border-dashed border-border bg-card/40 p-10 text-center text-sm text-muted-foreground">
              Fire a burst to see allow / block decisions appear here.
            </div>
          )}
          {clients.map((id) => {
            const entries = logs[id];
            const allowed = entries.filter((e) => e.allowed).length;
            const blocked = entries.length - allowed;
            return (
              <div
                key={id}
                className="rounded-xl border border-border bg-card p-5 shadow-lg shadow-black/10"
              >
                <div className="flex items-center justify-between mb-3">
                  <div className="flex items-center gap-3">
                    <span className="font-mono text-sm font-semibold">{id}</span>
                    <span className="text-xs text-muted-foreground">
                      {entries.length} requests
                    </span>
                  </div>
                  <div className="flex items-center gap-3 text-xs font-mono">
                    <span className="text-[color:var(--success)]">
                      {allowed} allowed
                    </span>
                    <span className="text-destructive">{blocked} blocked</span>
                  </div>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {[...entries].reverse().map((e) => (
                    <span
                      key={e.id}
                      title={
                        e.allowed
                          ? `Allowed · remaining ${e.remaining}`
                          : `Blocked · retry in ${e.retryAfter}s`
                      }
                      className={cn(
                        "inline-flex items-center justify-center min-w-7 h-7 px-1.5 rounded-md text-[11px] font-mono font-semibold border transition-colors",
                        e.allowed
                          ? "bg-[color:var(--success)]/15 text-[color:var(--success)] border-[color:var(--success)]/40"
                          : "bg-destructive/15 text-destructive border-destructive/40",
                      )}
                    >
                      {e.allowed ? e.remaining : "×"}
                    </span>
                  ))}
                </div>
              </div>
            );
          })}
        </section>

        <footer className="mt-12 pt-6 border-t border-border text-xs text-muted-foreground font-mono flex items-center justify-between gap-3 flex-wrap">
          <span>
            O(1) memory per client · weighted two-window average · thread-safe
            per-client isolation
          </span>
          <span className="text-foreground/70">
            Developed by{" "}
            <a
              href="https://www.linkedin.com/in/sriram-pranay-kumar/"
              target="_blank"
              rel="noopener noreferrer"
              className="hover:text-foreground transition-colors"
            >
              PranaySriram
            </a>
          </span>
        </footer>
      </div>
    </div>
  );
}
