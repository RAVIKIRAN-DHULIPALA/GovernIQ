/**
 * Compliance Ledger — Azure Blob Storage binding.
 * One JSON blob per assessment: ledger/GOV-2026-0611-001.json
 * Blobs are immutable once written (audit trail integrity): append never
 * overwrites an existing assessment id.
 */
import { BlobServiceClient, type ContainerClient } from "@azure/storage-blob";
import type { LedgerRecord } from "../types";
import {
  AzureServiceError,
  isTransientError,
  withRetry,
  type LedgerStore
} from "./interfaces";

function requireEnv(name: string): string {
  const v = process.env[name];
  if (!v) {
    throw new AzureServiceError(
      `Missing required environment variable ${name}`,
      "blob",
      false
    );
  }
  return v;
}

export class BlobLedgerStore implements LedgerStore {
  private container: ContainerClient;
  private ready: Promise<void> | null = null;

  constructor() {
    const service = BlobServiceClient.fromConnectionString(
      requireEnv("AZURE_STORAGE_CONNECTION_STRING")
    );
    this.container = service.getContainerClient(
      process.env.AZURE_STORAGE_CONTAINER ?? "compliance-ledger"
    );
  }

  private async ensureContainer(): Promise<void> {
    if (!this.ready) {
      this.ready = this.container.createIfNotExists().then(() => undefined);
    }
    return this.ready;
  }

  async append(record: LedgerRecord): Promise<void> {
    await this.ensureContainer();
    return withRetry(async () => {
      try {
        const blob = this.container.getBlockBlobClient(
          `${record.assessment_id}.json`
        );
        if (await blob.exists()) {
          throw new AzureServiceError(
            `Ledger record ${record.assessment_id} already exists — ledger records are immutable`,
            "blob",
            false
          );
        }
        const body = JSON.stringify(record, null, 2);
        await blob.upload(body, Buffer.byteLength(body), {
          blobHTTPHeaders: { blobContentType: "application/json" }
        });
      } catch (err) {
        if (err instanceof AzureServiceError) throw err;
        throw new AzureServiceError(
          `Ledger write failed: ${(err as Error).message}`,
          "blob",
          isTransientError(err),
          err
        );
      }
    });
  }

  async list(): Promise<LedgerRecord[]> {
    await this.ensureContainer();
    return withRetry(async () => {
      try {
        const records: LedgerRecord[] = [];
        for await (const item of this.container.listBlobsFlat()) {
          const blob = this.container.getBlockBlobClient(item.name);
          const buf = await blob.downloadToBuffer();
          records.push(JSON.parse(buf.toString("utf-8")));
        }
        return records.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
      } catch (err) {
        if (err instanceof AzureServiceError) throw err;
        throw new AzureServiceError(
          `Ledger list failed: ${(err as Error).message}`,
          "blob",
          isTransientError(err),
          err
        );
      }
    });
  }

  async get(assessmentId: string): Promise<LedgerRecord | null> {
    await this.ensureContainer();
    if (!/^GOV-[\dA-Za-z-]+$/.test(assessmentId)) return null;
    return withRetry(async () => {
      try {
        const blob = this.container.getBlockBlobClient(`${assessmentId}.json`);
        if (!(await blob.exists())) return null;
        const buf = await blob.downloadToBuffer();
        return JSON.parse(buf.toString("utf-8")) as LedgerRecord;
      } catch (err) {
        if (err instanceof AzureServiceError) throw err;
        throw new AzureServiceError(
          `Ledger read failed: ${(err as Error).message}`,
          "blob",
          isTransientError(err),
          err
        );
      }
    });
  }

  async delete(assessmentId: string): Promise<boolean> {
    await this.ensureContainer();
    if (!/^GOV-[\dA-Za-z-]+$/.test(assessmentId)) return false;
    return withRetry(async () => {
      try {
        const blob = this.container.getBlockBlobClient(`${assessmentId}.json`);
        const res = await blob.deleteIfExists();
        return res.succeeded;
      } catch (err) {
        if (err instanceof AzureServiceError) throw err;
        throw new AzureServiceError(
          `Ledger delete failed: ${(err as Error).message}`,
          "blob",
          isTransientError(err),
          err
        );
      }
    });
  }
}
