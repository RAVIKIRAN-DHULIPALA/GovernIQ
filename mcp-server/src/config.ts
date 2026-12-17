import os from "node:os";
import path from "node:path";

const env = process.env;
const list = (v?: string) => (v ? v.split(/[,;]/).map((s) => s.trim()).filter(Boolean) : []);
const num = (v: string | undefined, d: number) => (v && !Number.isNaN(Number(v)) ? Number(v) : d);

export const config = {
  // --- OWASP rule source -------------------------------------------------------------
  owaspRepo: env.OWASP_AITG_REPO ?? "OWASP/www-project-ai-testing-guide",
  owaspRef: env.OWASP_AITG_REF ?? "main",
  owaspLocalPath: env.OWASP_AITG_LOCAL_PATH || undefined,
  githubToken: env.GITHUB_TOKEN || env.GH_TOKEN || undefined,
  cacheDir: env.OWASP_AUDIT_CACHE_DIR ?? path.join(os.homedir(), ".cache", "owasp-ai-audit-mcp"),
  cacheTtlMs: num(env.OWASP_AITG_CACHE_TTL_HOURS, 24) * 3600_000,
  fetchTimeoutMs: num(env.OWASP_FETCH_TIMEOUT_MS, 20_000),

  // --- Guard rails for what this server may touch ------------------------------------
  /** Directories audit tools may read. Empty = unrestricted (stdio default); HTTP mode defaults to cwd. */
  allowedRoots: list(env.AUDIT_ALLOWED_ROOTS),
  /** Hostnames dynamic tests may send attack payloads to. Empty = any (each call still needs authorized:true). */
  allowedTargetHosts: list(env.AUDIT_ALLOWED_TARGET_HOSTS).map((h) => h.toLowerCase()),
  outputDir: env.AUDIT_OUTPUT_DIR || undefined,

  // --- Optional LLM judge (OpenAI-compatible /chat/completions) ----------------------
  judge: {
    baseUrl: env.AUDIT_JUDGE_BASE_URL || undefined,
    apiKey: env.AUDIT_JUDGE_API_KEY || undefined,
    model: env.AUDIT_JUDGE_MODEL || undefined,
    /** Extra header name for the key, e.g. "api-key" for Azure OpenAI. Default: Authorization: Bearer. */
    apiKeyHeader: env.AUDIT_JUDGE_API_KEY_HEADER || undefined,
  },

  // --- HTTP transport ----------------------------------------------------------------
  http: {
    host: env.MCP_HTTP_HOST ?? "127.0.0.1",
    port: num(env.MCP_HTTP_PORT ?? env.PORT, 3333),
    authToken: env.MCP_AUTH_TOKEN || undefined,
    allowedOrigins: list(env.MCP_ALLOWED_ORIGINS),
  },
};

export type TransportMode = "stdio" | "http";
export let transportMode: TransportMode = "stdio";
export function setTransportMode(m: TransportMode) {
  transportMode = m;
}

export function judgeApiConfigured(): boolean {
  return !!(config.judge.baseUrl && config.judge.model);
}
