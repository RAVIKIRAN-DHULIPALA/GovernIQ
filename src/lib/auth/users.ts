/**
 * User store — local (username/password) and Azure AD users.
 *
 * Security decisions:
 *  - Passwords hashed with PBKDF2-SHA512, 120k iterations, per-user salt
 *    (node:crypto only; no native deps).
 *  - Login failures are answered with one generic message — no user
 *    enumeration via error text or timing of the "user missing" branch
 *    (a dummy verify runs when the user is unknown).
 *  - Account lockout: 5 failed attempts → 15 min lock (in-memory per
 *    instance; documented limitation for multi-instance deployments).
 *  - Bootstrap: if no users exist, an admin is created from
 *    ADMIN_USERNAME / ADMIN_PASSWORD env vars at first login attempt.
 *  - Azure AD users are auto-provisioned on first sign-in with role
 *    "member" (or "admin" when their email is in ADMIN_EMAILS).
 *  - Password policy: ≥ 10 chars, at least one letter and one digit.
 */
import { pbkdf2Sync, randomBytes, randomUUID, timingSafeEqual } from "crypto";
import {
  BlobJsonBackend,
  MemoryJsonBackend,
  blobBackendAvailable,
  type JsonBackend
} from "../azure/jsonBlob";

export type UserRole = "admin" | "member";

export interface UserRecord {
  id: string;
  source: "local" | "azure-ad";
  username?: string;
  email?: string;
  name: string;
  role: UserRole;
  password_hash?: string;
  password_salt?: string;
  disabled: boolean;
  /** Per-user daily assessment quota; -1 = unlimited; undefined = env default. */
  daily_assessment_limit?: number;
  created_at: string;
}

const USERS_KEY = "users.json";
const PBKDF2_ITERATIONS = 120_000;

const LOCKOUT_THRESHOLD = 5;
const LOCKOUT_WINDOW_MS = 15 * 60 * 1000;

export class UserStoreError extends Error {
  constructor(message: string, public readonly statusCode: number = 400) {
    super(message);
    this.name = "UserStoreError";
  }
}

export function hashPassword(password: string, salt?: string) {
  const s = salt ?? randomBytes(16).toString("hex");
  const hash = pbkdf2Sync(password, s, PBKDF2_ITERATIONS, 64, "sha512").toString("hex");
  return { salt: s, hash };
}

export function validatePasswordPolicy(password: string): string | null {
  if (typeof password !== "string" || password.length < 10)
    return "Password must be at least 10 characters";
  if (password.length > 200) return "Password too long";
  if (!/[a-zA-Z]/.test(password) || !/\d/.test(password))
    return "Password must contain at least one letter and one digit";
  return null;
}

export class UserStore {
  private lockouts = new Map<string, { failures: number; until: number }>();

  constructor(
    private backend: JsonBackend,
    private now: () => number = Date.now
  ) {}

  private async readAll(): Promise<UserRecord[]> {
    const raw = await this.backend.read(USERS_KEY);
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      // Corrupt store must not lock everyone out of recovery: treat as empty
      // so bootstrap can recreate an admin, but never silently overwrite —
      // writeAll preserves a backup.
      return [];
    }
  }

  private async writeAll(users: UserRecord[]): Promise<void> {
    const existing = await this.backend.read(USERS_KEY);
    if (existing) await this.backend.write(`${USERS_KEY}.bak`, existing);
    await this.backend.write(USERS_KEY, JSON.stringify(users, null, 2));
  }

  async list(): Promise<UserRecord[]> {
    await this.ensureBootstrap();
    return this.readAll();
  }

  async findByUsername(username: string): Promise<UserRecord | null> {
    const users = await this.readAll();
    const u = username.trim().toLowerCase();
    return users.find((x) => x.username?.toLowerCase() === u) ?? null;
  }

  async findByEmail(email: string): Promise<UserRecord | null> {
    const users = await this.readAll();
    const e = email.trim().toLowerCase();
    return users.find((x) => x.email?.toLowerCase() === e) ?? null;
  }

  async findById(id: string): Promise<UserRecord | null> {
    const users = await this.readAll();
    return users.find((x) => x.id === id) ?? null;
  }

  /** Create the first admin from env when the store is empty. */
  async ensureBootstrap(): Promise<void> {
    const users = await this.readAll();
    if (users.length > 0) return;
    const username = process.env.ADMIN_USERNAME;
    const password = process.env.ADMIN_PASSWORD;
    if (!username || !password) return; // AAD-only setup is legitimate
    const policyError = validatePasswordPolicy(password);
    if (policyError) {
      console.error(`ADMIN_PASSWORD rejected: ${policyError}. No admin created.`);
      return;
    }
    const { salt, hash } = hashPassword(password);
    await this.writeAll([
      {
        id: randomUUID(),
        source: "local",
        username: username.toLowerCase(),
        name: "Administrator",
        role: "admin",
        password_hash: hash,
        password_salt: salt,
        disabled: false,
        created_at: new Date().toISOString()
      }
    ]);
  }

  async createLocalUser(input: {
    username: string;
    password: string;
    name: string;
    email?: string;
    role: UserRole;
    daily_assessment_limit?: number;
  }): Promise<UserRecord> {
    const username = input.username?.trim().toLowerCase();
    if (!username || !/^[a-z0-9._-]{3,40}$/.test(username)) {
      throw new UserStoreError(
        "Username must be 3-40 chars: letters, digits, dot, dash, underscore"
      );
    }
    const policyError = validatePasswordPolicy(input.password);
    if (policyError) throw new UserStoreError(policyError);
    if (!input.name?.trim()) throw new UserStoreError("Name is required");
    if (!["admin", "member"].includes(input.role)) {
      throw new UserStoreError("Role must be admin or member");
    }
    const users = await this.readAll();
    if (users.some((u) => u.username?.toLowerCase() === username)) {
      throw new UserStoreError("Username already exists", 409);
    }
    if (
      input.email &&
      users.some((u) => u.email?.toLowerCase() === input.email!.toLowerCase())
    ) {
      throw new UserStoreError("Email already in use", 409);
    }
    const { salt, hash } = hashPassword(input.password);
    const record: UserRecord = {
      id: randomUUID(),
      source: "local",
      username,
      email: input.email?.trim().toLowerCase(),
      name: input.name.trim(),
      role: input.role,
      password_hash: hash,
      password_salt: salt,
      disabled: false,
      daily_assessment_limit: input.daily_assessment_limit,
      created_at: new Date().toISOString()
    };
    users.push(record);
    await this.writeAll(users);
    return record;
  }

  /** Auto-provision an Azure AD user on first sign-in. */
  async ensureExternalUser(profile: {
    oid: string;
    email?: string;
    name?: string;
  }): Promise<UserRecord> {
    const users = await this.readAll();
    let user = users.find((u) => u.id === profile.oid);
    if (user) return user;
    const adminEmails = (process.env.ADMIN_EMAILS ?? "")
      .split(",")
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean);
    user = {
      id: profile.oid,
      source: "azure-ad",
      email: profile.email?.toLowerCase(),
      name: profile.name ?? profile.email ?? "Azure AD user",
      role:
        profile.email && adminEmails.includes(profile.email.toLowerCase())
          ? "admin"
          : "member",
      disabled: false,
      created_at: new Date().toISOString()
    };
    users.push(user);
    await this.writeAll(users);
    return user;
  }

  /**
   * Verify credentials. Returns the user on success, null on any failure
   * (one generic outcome — no enumeration). Applies lockout.
   */
  async verifyCredentials(
    username: string,
    password: string
  ): Promise<UserRecord | null> {
    await this.ensureBootstrap();
    const key = username.trim().toLowerCase();
    const lock = this.lockouts.get(key);
    if (lock && lock.until > this.now()) return null;

    const user = await this.findByUsername(key);
    if (!user || !user.password_hash || !user.password_salt || user.disabled) {
      // Equalise timing with a dummy hash computation.
      hashPassword(password ?? "", "00".repeat(16));
      this.recordFailure(key);
      return null;
    }
    const candidate = hashPassword(password, user.password_salt).hash;
    const match =
      candidate.length === user.password_hash.length &&
      timingSafeEqual(Buffer.from(candidate), Buffer.from(user.password_hash));
    if (!match) {
      this.recordFailure(key);
      return null;
    }
    this.lockouts.delete(key);
    return user;
  }

  private recordFailure(key: string) {
    const entry = this.lockouts.get(key) ?? { failures: 0, until: 0 };
    entry.failures += 1;
    if (entry.failures >= LOCKOUT_THRESHOLD) {
      entry.until = this.now() + LOCKOUT_WINDOW_MS;
      entry.failures = 0;
    }
    this.lockouts.set(key, entry);
  }

  isLocked(username: string): boolean {
    const lock = this.lockouts.get(username.trim().toLowerCase());
    return Boolean(lock && lock.until > this.now());
  }

  async update(
    id: string,
    patch: Partial<
      Pick<UserRecord, "role" | "disabled" | "daily_assessment_limit" | "name">
    > & { password?: string },
    actingUserId: string
  ): Promise<UserRecord> {
    const users = await this.readAll();
    const user = users.find((u) => u.id === id);
    if (!user) throw new UserStoreError("User not found", 404);

    // Edge: an admin cannot demote or disable themselves — prevents
    // locking the last admin out of the system.
    if (id === actingUserId && (patch.role === "member" || patch.disabled === true)) {
      throw new UserStoreError("You cannot demote or disable your own account", 409);
    }
    // Edge: never remove the last enabled admin.
    const wouldRemoveAdmin =
      user.role === "admin" && (patch.role === "member" || patch.disabled === true);
    if (wouldRemoveAdmin) {
      const otherAdmins = users.filter(
        (u) => u.role === "admin" && !u.disabled && u.id !== id
      );
      if (otherAdmins.length === 0) {
        throw new UserStoreError("Cannot remove the last enabled admin", 409);
      }
    }
    if (patch.password !== undefined) {
      if (user.source !== "local") {
        throw new UserStoreError("Azure AD users cannot have a local password", 400);
      }
      const policyError = validatePasswordPolicy(patch.password);
      if (policyError) throw new UserStoreError(policyError);
      const { salt, hash } = hashPassword(patch.password);
      user.password_hash = hash;
      user.password_salt = salt;
    }
    if (patch.role !== undefined) user.role = patch.role;
    if (patch.disabled !== undefined) user.disabled = patch.disabled;
    if (patch.name !== undefined && patch.name.trim()) user.name = patch.name.trim();
    if (patch.daily_assessment_limit !== undefined) {
      const v = patch.daily_assessment_limit;
      if (!Number.isInteger(v) || v < -1 || v > 100000) {
        throw new UserStoreError("daily_assessment_limit must be -1 (unlimited) or 0..100000");
      }
      user.daily_assessment_limit = v;
    }
    await this.writeAll(users);
    return user;
  }
}

// ── Singleton wiring ─────────────────────────────────────────────────────
let store: UserStore | null = null;

export function getUserStore(): UserStore {
  if (!store) {
    store = new UserStore(
      blobBackendAvailable()
        ? new BlobJsonBackend("governiq-users")
        : new MemoryJsonBackend()
    );
  }
  return store;
}

export function __setUserStore(s: UserStore | null): void {
  store = s;
}
