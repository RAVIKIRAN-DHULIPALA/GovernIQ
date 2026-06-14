/**
 * Configuration service — makes the ontology and organisation profile
 * runtime-editable while keeping the deterministic core synchronous.
 *
 * Behaviour:
 *  - Defaults to the seed JSON shipped in src/data (always valid).
 *  - When blob storage is configured, loads persisted overrides on first
 *    use and caches them (60s TTL); saves validate + persist + activate.
 *  - Every save validates schema AND cross-references; an edit that breaks
 *    referential integrity (e.g. deleting a control still used by a tier
 *    or product) is rejected with the full error list.
 *  - Versioned: each save bumps version and records who/when.
 *  - resetToSeed() restores shipped defaults (and persists the reset).
 */
import seedOntology from "@/data/ontology.json";
import seedOrgProfile from "@/data/org_profile.json";
import {
  formatZodErrors,
  ontologySchema,
  orgProfileSchema,
  validateCrossReferences,
  type OntologyConfig,
  type OrgProfileConfig
} from "./schemas";
import {
  BlobJsonBackend,
  MemoryJsonBackend,
  blobBackendAvailable,
  type JsonBackend
} from "../azure/jsonBlob";

export interface ConfigMeta {
  version: number;
  updated_at: string | null;
  updated_by: string | null;
  source: "seed" | "custom";
}

export interface ActiveConfig {
  ontology: OntologyConfig;
  orgProfile: OrgProfileConfig;
  ontologyMeta: ConfigMeta;
  orgProfileMeta: ConfigMeta;
}

export class ConfigValidationError extends Error {
  constructor(public readonly errors: string[]) {
    super(`Configuration rejected: ${errors.join("; ")}`);
    this.name = "ConfigValidationError";
  }
}

const SEED_META: ConfigMeta = {
  version: 0,
  updated_at: null,
  updated_by: null,
  source: "seed"
};

function seedConfig(): ActiveConfig {
  return {
    ontology: ontologySchema.parse(seedOntology),
    orgProfile: orgProfileSchema.parse(seedOrgProfile),
    ontologyMeta: { ...SEED_META },
    orgProfileMeta: { ...SEED_META }
  };
}

const CACHE_TTL_MS = 60_000;

export class ConfigService {
  private active: ActiveConfig;
  private loadedAt = 0;

  constructor(private backend: JsonBackend | null) {
    this.active = seedConfig();
  }

  /** Synchronous read of the currently active config. */
  get(): ActiveConfig {
    return this.active;
  }

  /** Refresh from the backend if stale. Safe to call on every request. */
  async ensureFresh(force = false): Promise<void> {
    if (!this.backend) return;
    if (!force && Date.now() - this.loadedAt < CACHE_TTL_MS) return;
    try {
      const [ont, org] = await Promise.all([
        this.backend.read("ontology.json"),
        this.backend.read("org_profile.json")
      ]);
      if (ont) {
        const parsed = JSON.parse(ont);
        this.active.ontology = ontologySchema.parse(parsed.config);
        this.active.ontologyMeta = parsed.meta ?? { ...SEED_META, source: "custom" };
      }
      if (org) {
        const parsed = JSON.parse(org);
        this.active.orgProfile = orgProfileSchema.parse(parsed.config);
        this.active.orgProfileMeta = parsed.meta ?? { ...SEED_META, source: "custom" };
      }
      this.loadedAt = Date.now();
    } catch (err) {
      // A corrupted persisted config must never brick the system:
      // fall back to last-known-good in-memory state and log.
      console.error(
        "Config refresh failed; keeping last-known-good configuration:",
        (err as Error).message
      );
      this.loadedAt = Date.now();
    }
  }

  async saveOntology(input: unknown, updatedBy: string): Promise<ConfigMeta> {
    const parsed = ontologySchema.safeParse(input);
    if (!parsed.success) {
      throw new ConfigValidationError(formatZodErrors(parsed.error));
    }
    // Cross-check: the org profile must still be valid against this catalogue.
    const crossErrors = validateCrossReferences(parsed.data, this.active.orgProfile);
    if (crossErrors.length > 0) {
      throw new ConfigValidationError(crossErrors);
    }
    const meta: ConfigMeta = {
      version: this.active.ontologyMeta.version + 1,
      updated_at: new Date().toISOString(),
      updated_by: updatedBy,
      source: "custom"
    };
    if (this.backend) {
      await this.backend.write(
        "ontology.json",
        JSON.stringify({ meta, config: parsed.data }, null, 2)
      );
    }
    this.active.ontology = parsed.data;
    this.active.ontologyMeta = meta;
    return meta;
  }

  async saveOrgProfile(input: unknown, updatedBy: string): Promise<ConfigMeta> {
    const parsed = orgProfileSchema.safeParse(input);
    if (!parsed.success) {
      throw new ConfigValidationError(formatZodErrors(parsed.error));
    }
    const crossErrors = validateCrossReferences(this.active.ontology, parsed.data);
    if (crossErrors.length > 0) {
      throw new ConfigValidationError(crossErrors);
    }
    const meta: ConfigMeta = {
      version: this.active.orgProfileMeta.version + 1,
      updated_at: new Date().toISOString(),
      updated_by: updatedBy,
      source: "custom"
    };
    if (this.backend) {
      await this.backend.write(
        "org_profile.json",
        JSON.stringify({ meta, config: parsed.data }, null, 2)
      );
    }
    this.active.orgProfile = parsed.data;
    this.active.orgProfileMeta = meta;
    return meta;
  }

  async resetToSeed(updatedBy: string): Promise<void> {
    const fresh = seedConfig();
    const stamp = new Date().toISOString();
    this.active = fresh;
    this.active.ontologyMeta = {
      version: this.active.ontologyMeta.version,
      updated_at: stamp,
      updated_by: updatedBy,
      source: "seed"
    };
    this.active.orgProfileMeta = { ...this.active.ontologyMeta };
    if (this.backend) {
      await this.backend.delete("ontology.json");
      await this.backend.delete("org_profile.json");
    }
  }
}

// ── Singleton wiring ─────────────────────────────────────────────────────
let service: ConfigService | null = null;

export function getConfigService(): ConfigService {
  if (!service) {
    service = new ConfigService(
      blobBackendAvailable() ? new BlobJsonBackend("governiq-config") : null
    );
  }
  return service;
}

/** Test hook: inject a service backed by MemoryJsonBackend (or null). */
export function __setConfigService(s: ConfigService | null): void {
  service = s;
}

export function makeMemoryConfigService(): ConfigService {
  return new ConfigService(new MemoryJsonBackend());
}
