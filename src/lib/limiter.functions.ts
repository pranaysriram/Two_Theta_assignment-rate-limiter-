import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { limiter, CONFIG } from "./limiter.server";

export const requestSlot = createServerFn({ method: "POST" })
  .inputValidator((d) => z.object({ clientId: z.string().min(1).max(64) }).parse(d))
  .handler(async ({ data }) => {
    const r = limiter.allow(data.clientId);
    return { ...r, clientId: data.clientId, timestamp: Date.now() };
  });

export const getConfig = createServerFn({ method: "GET" }).handler(async () => CONFIG);

export const resetLimiter = createServerFn({ method: "POST" })
  .inputValidator((d) => z.object({ clientId: z.string().optional() }).parse(d ?? {}))
  .handler(async ({ data }) => {
    limiter.reset(data.clientId);
    return { ok: true };
  });