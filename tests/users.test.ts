/**
 * User store — hashing, credential verification, lockout, bootstrap,
 * admin-safety invariants, Azure AD auto-provisioning.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  UserStore,
  UserStoreError,
  hashPassword,
  validatePasswordPolicy
} from "@/lib/auth/users";
import { MemoryJsonBackend } from "@/lib/azure/jsonBlob";

const ENV_KEYS = ["ADMIN_USERNAME", "ADMIN_PASSWORD", "ADMIN_EMAILS"];
const saved: Record<string, string | undefined> = {};

beforeEach(() => {
  for (const k of ENV_KEYS) {
    saved[k] = process.env[k];
    delete process.env[k];
  }
});
afterEach(() => {
  for (const k of ENV_KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

function makeStore(now?: () => number) {
  return new UserStore(new MemoryJsonBackend(), now);
}

async function withUser(store: UserStore, role: "admin" | "member" = "member") {
  return store.createLocalUser({
    username: `user${Math.random().toString(36).slice(2, 8)}`,
    password: "correct-h0rse-battery",
    name: "Test User",
    role
  });
}

describe("password hashing & policy", () => {
  it("same password + same salt → same hash; different salt → different hash", () => {
    const a = hashPassword("hunter2hunter2x1");
    const b = hashPassword("hunter2hunter2x1");
    expect(a.hash).not.toBe(b.hash); // random salts
    expect(hashPassword("hunter2hunter2x1", a.salt).hash).toBe(a.hash);
  });

  it("policy rejects short, letter-only, digit-only, and absurdly long passwords", () => {
    expect(validatePasswordPolicy("short1")).toBeTruthy();
    expect(validatePasswordPolicy("onlyletters")).toBeTruthy();
    expect(validatePasswordPolicy("0123456789")).toBeTruthy();
    expect(validatePasswordPolicy("x1".repeat(150))).toBeTruthy();
    expect(validatePasswordPolicy("goodpass123")).toBeNull();
  });
});

describe("create / verify", () => {
  it("creates a user and verifies correct credentials", async () => {
    const store = makeStore();
    await store.createLocalUser({
      username: "Ravi.K",
      password: "myS3curePassword",
      name: "Ravi",
      role: "admin"
    });
    // Username matching is case-insensitive
    const user = await store.verifyCredentials("ravi.k", "myS3curePassword");
    expect(user?.name).toBe("Ravi");
  });

  it("rejects wrong password, unknown user, and disabled user identically (null)", async () => {
    const store = makeStore();
    const u = await withUser(store);
    expect(await store.verifyCredentials(u.username!, "wrongpass123")).toBeNull();
    expect(await store.verifyCredentials("ghost", "whatever123")).toBeNull();
    const admin = await withUser(store, "admin");
    await store.update(u.id, { disabled: true }, admin.id);
    expect(
      await store.verifyCredentials(u.username!, "correct-h0rse-battery")
    ).toBeNull();
  });

  it("rejects duplicate usernames with 409", async () => {
    const store = makeStore();
    await store.createLocalUser({
      username: "dupe",
      password: "password1234",
      name: "A",
      role: "member"
    });
    await expect(
      store.createLocalUser({
        username: "DUPE",
        password: "password1234",
        name: "B",
        role: "member"
      })
    ).rejects.toMatchObject({ statusCode: 409 });
  });

  it("rejects malformed usernames (edge: spaces, injection chars)", async () => {
    const store = makeStore();
    for (const bad of ["ab", "has space", "semi;colon", "x".repeat(50)]) {
      await expect(
        store.createLocalUser({
          username: bad,
          password: "password1234",
          name: "X",
          role: "member"
        })
      ).rejects.toThrow(UserStoreError);
    }
  });
});

describe("lockout", () => {
  it("locks after 5 failures and unlocks after the window", async () => {
    let t = 1_000_000;
    const store = makeStore(() => t);
    const u = await withUser(store);
    for (let i = 0; i < 5; i++) {
      await store.verifyCredentials(u.username!, "wrongpass123");
    }
    expect(store.isLocked(u.username!)).toBe(true);
    // Correct password during lockout still fails
    expect(
      await store.verifyCredentials(u.username!, "correct-h0rse-battery")
    ).toBeNull();
    // After 15 minutes the lock expires
    t += 15 * 60 * 1000 + 1;
    expect(store.isLocked(u.username!)).toBe(false);
    expect(
      await store.verifyCredentials(u.username!, "correct-h0rse-battery")
    ).not.toBeNull();
  });

  it("successful login clears the failure counter", async () => {
    const store = makeStore();
    const u = await withUser(store);
    for (let i = 0; i < 4; i++) {
      await store.verifyCredentials(u.username!, "wrongpass123");
    }
    expect(
      await store.verifyCredentials(u.username!, "correct-h0rse-battery")
    ).not.toBeNull();
    // 4 more failures allowed again before lock
    for (let i = 0; i < 4; i++) {
      await store.verifyCredentials(u.username!, "wrongpass123");
    }
    expect(store.isLocked(u.username!)).toBe(false);
  });
});

describe("bootstrap", () => {
  it("creates the env admin when the store is empty", async () => {
    process.env.ADMIN_USERNAME = "root";
    process.env.ADMIN_PASSWORD = "bootstrap-pw-1";
    const store = makeStore();
    const user = await store.verifyCredentials("root", "bootstrap-pw-1");
    expect(user?.role).toBe("admin");
  });

  it("does not bootstrap when users already exist", async () => {
    process.env.ADMIN_USERNAME = "root";
    process.env.ADMIN_PASSWORD = "bootstrap-pw-1";
    const store = makeStore();
    await withUser(store);
    expect(await store.verifyCredentials("root", "bootstrap-pw-1")).toBeNull();
  });

  it("refuses to bootstrap with a policy-violating ADMIN_PASSWORD (edge)", async () => {
    process.env.ADMIN_USERNAME = "root";
    process.env.ADMIN_PASSWORD = "weak";
    const store = makeStore();
    expect(await store.verifyCredentials("root", "weak")).toBeNull();
    expect((await store.list()).length).toBe(0);
  });

  it("no env vars → empty store, no crash (AAD-only deployments)", async () => {
    const store = makeStore();
    expect(await store.list()).toEqual([]);
  });
});

describe("admin-safety invariants", () => {
  it("an admin cannot demote or disable themselves", async () => {
    const store = makeStore();
    const admin = await withUser(store, "admin");
    await expect(
      store.update(admin.id, { role: "member" }, admin.id)
    ).rejects.toMatchObject({ statusCode: 409 });
    await expect(
      store.update(admin.id, { disabled: true }, admin.id)
    ).rejects.toMatchObject({ statusCode: 409 });
  });

  it("the last enabled admin cannot be demoted or disabled by anyone", async () => {
    const store = makeStore();
    const admin = await withUser(store, "admin");
    const other = await withUser(store, "member");
    await expect(
      store.update(admin.id, { disabled: true }, other.id)
    ).rejects.toThrow(/last enabled admin/);
  });

  it("demotion works when another enabled admin exists", async () => {
    const store = makeStore();
    const a1 = await withUser(store, "admin");
    const a2 = await withUser(store, "admin");
    const updated = await store.update(a1.id, { role: "member" }, a2.id);
    expect(updated.role).toBe("member");
  });

  it("password reset is local-only; AAD users are rejected (edge)", async () => {
    const store = makeStore();
    const admin = await withUser(store, "admin");
    const aad = await store.ensureExternalUser({
      oid: "aad-oid-1",
      email: "person@corp.com",
      name: "AAD Person"
    });
    await expect(
      store.update(aad.id, { password: "newpassword1" }, admin.id)
    ).rejects.toThrow(/Azure AD/);
  });

  it("daily limit validation rejects nonsense values", async () => {
    const store = makeStore();
    const admin = await withUser(store, "admin");
    const u = await withUser(store);
    for (const bad of [-2, 1.5, NaN, 1e9]) {
      await expect(
        store.update(u.id, { daily_assessment_limit: bad as number }, admin.id)
      ).rejects.toThrow(UserStoreError);
    }
    const ok = await store.update(u.id, { daily_assessment_limit: -1 }, admin.id);
    expect(ok.daily_assessment_limit).toBe(-1);
  });
});

describe("Azure AD auto-provisioning", () => {
  it("provisions on first sign-in, reuses on subsequent sign-ins", async () => {
    const store = makeStore();
    const first = await store.ensureExternalUser({
      oid: "oid-123",
      email: "dev@corp.com",
      name: "Dev"
    });
    const second = await store.ensureExternalUser({ oid: "oid-123" });
    expect(second.id).toBe(first.id);
    expect((await store.list()).length).toBe(1);
  });

  it("grants admin when the email is in ADMIN_EMAILS (case-insensitive)", async () => {
    process.env.ADMIN_EMAILS = "Boss@Corp.com, other@x.com";
    const store = makeStore();
    const boss = await store.ensureExternalUser({
      oid: "oid-boss",
      email: "boss@corp.com",
      name: "Boss"
    });
    expect(boss.role).toBe("admin");
    const dev = await store.ensureExternalUser({
      oid: "oid-dev",
      email: "dev@corp.com",
      name: "Dev"
    });
    expect(dev.role).toBe("member");
  });
});
