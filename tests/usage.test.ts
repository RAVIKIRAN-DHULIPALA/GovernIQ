/**
 * Per-user daily quotas — boundaries, unlimited/zero limits, UTC rollover,
 * id sanitisation, corrupt counters.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { UsageService, resolveDailyLimit, utcDay, FALLBACK_DAILY_LIMIT } from "@/lib/usage";
import { MemoryJsonBackend } from "@/lib/azure/jsonBlob";

let savedEnv: string | undefined;
beforeEach(() => {
  savedEnv = process.env.DEFAULT_DAILY_ASSESSMENT_LIMIT;
  delete process.env.DEFAULT_DAILY_ASSESSMENT_LIMIT;
});
afterEach(() => {
  if (savedEnv === undefined) delete process.env.DEFAULT_DAILY_ASSESSMENT_LIMIT;
  else process.env.DEFAULT_DAILY_ASSESSMENT_LIMIT = savedEnv;
});

describe("resolveDailyLimit", () => {
  it("user override wins over env default", () => {
    process.env.DEFAULT_DAILY_ASSESSMENT_LIMIT = "20";
    expect(resolveDailyLimit({ daily_assessment_limit: 3 })).toBe(3);
    expect(resolveDailyLimit({ daily_assessment_limit: -1 })).toBe(-1);
    expect(resolveDailyLimit({ daily_assessment_limit: 0 })).toBe(0);
  });
  it("falls back to env, then to the built-in default", () => {
    process.env.DEFAULT_DAILY_ASSESSMENT_LIMIT = "25";
    expect(resolveDailyLimit(null)).toBe(25);
    delete process.env.DEFAULT_DAILY_ASSESSMENT_LIMIT;
    expect(resolveDailyLimit(null)).toBe(FALLBACK_DAILY_LIMIT);
  });
  it("garbage env values are ignored (edge)", () => {
    process.env.DEFAULT_DAILY_ASSESSMENT_LIMIT = "banana";
    expect(resolveDailyLimit(null)).toBe(FALLBACK_DAILY_LIMIT);
    process.env.DEFAULT_DAILY_ASSESSMENT_LIMIT = "-5";
    expect(resolveDailyLimit(null)).toBe(FALLBACK_DAILY_LIMIT);
  });
});

describe("UsageService.checkQuota", () => {
  it("allows up to the limit and blocks at it (boundary)", async () => {
    const svc = new UsageService(new MemoryJsonBackend());
    const user = { id: "u1", daily_assessment_limit: 2 };
    expect((await svc.checkQuota(user)).allowed).toBe(true);
    await svc.increment("u1", utcDay());
    expect((await svc.checkQuota(user)).allowed).toBe(true);
    expect((await svc.checkQuota(user)).remaining).toBe(1);
    await svc.increment("u1", utcDay());
    const q = await svc.checkQuota(user);
    expect(q.allowed).toBe(false);
    expect(q.remaining).toBe(0);
    expect(q.used).toBe(2);
  });

  it("limit -1 is unlimited; limit 0 blocks immediately (edges)", async () => {
    const svc = new UsageService(new MemoryJsonBackend());
    expect(
      (await svc.checkQuota({ id: "u2", daily_assessment_limit: -1 })).allowed
    ).toBe(true);
    expect(
      (await svc.checkQuota({ id: "u3", daily_assessment_limit: 0 })).allowed
    ).toBe(false);
  });

  it("quota resets across the UTC day boundary", async () => {
    const svc = new UsageService(new MemoryJsonBackend());
    const user = { id: "u4", daily_assessment_limit: 1 };
    const day1 = new Date("2026-06-11T23:59:00Z");
    const day2 = new Date("2026-06-12T00:01:00Z");
    await svc.increment("u4", utcDay(day1));
    expect((await svc.checkQuota(user, day1)).allowed).toBe(false);
    expect((await svc.checkQuota(user, day2)).allowed).toBe(true);
  });

  it("usage is isolated per user", async () => {
    const svc = new UsageService(new MemoryJsonBackend());
    await svc.increment("alice", utcDay());
    expect(await svc.getCount("bob", utcDay())).toBe(0);
  });

  it("sanitises hostile user ids in storage keys (edge)", async () => {
    const backend = new MemoryJsonBackend();
    const svc = new UsageService(backend);
    await svc.increment("../../etc/passwd", utcDay());
    for (const key of backend.store.keys()) {
      expect(key).not.toContain("..");
      expect(key.startsWith("usage/")).toBe(true);
    }
  });

  it("corrupt counter blob resets to zero instead of crashing (edge)", async () => {
    const backend = new MemoryJsonBackend();
    const svc = new UsageService(backend);
    await svc.increment("u5", "2026-06-12");
    // Corrupt it
    for (const key of backend.store.keys()) backend.store.set(key, "{broken");
    expect(await svc.getCount("u5", "2026-06-12")).toBe(0);
    expect(await svc.increment("u5", "2026-06-12")).toBe(1);
  });
});
