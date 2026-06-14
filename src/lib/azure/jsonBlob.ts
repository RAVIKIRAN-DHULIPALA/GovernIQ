/**
 * Generic JSON blob backend — shared by the config store, user store, and
 * usage store. Injectable so every consumer is testable without Azure.
 */
import { BlobServiceClient, type ContainerClient } from "@azure/storage-blob";

export interface JsonBackend {
  read(key: string): Promise<string | null>;
  write(key: string, content: string): Promise<void>;
  delete(key: string): Promise<void>;
  list(prefix?: string): Promise<string[]>;
}

export class MemoryJsonBackend implements JsonBackend {
  store = new Map<string, string>();
  async read(key: string) {
    return this.store.get(key) ?? null;
  }
  async write(key: string, content: string) {
    this.store.set(key, content);
  }
  async delete(key: string) {
    this.store.delete(key);
  }
  async list(prefix = "") {
    return Array.from(this.store.keys()).filter((k) => k.startsWith(prefix));
  }
}

export class BlobJsonBackend implements JsonBackend {
  private container: ContainerClient;
  private ready: Promise<unknown> | null = null;

  constructor(containerName: string, connectionString?: string) {
    const conn =
      connectionString ?? process.env.AZURE_STORAGE_CONNECTION_STRING;
    if (!conn) {
      throw new Error(
        "AZURE_STORAGE_CONNECTION_STRING is required for blob-backed storage"
      );
    }
    this.container = BlobServiceClient.fromConnectionString(
      conn
    ).getContainerClient(containerName);
  }

  private ensure() {
    if (!this.ready) this.ready = this.container.createIfNotExists();
    return this.ready;
  }

  async read(key: string): Promise<string | null> {
    await this.ensure();
    const blob = this.container.getBlockBlobClient(key);
    if (!(await blob.exists())) return null;
    const buf = await blob.downloadToBuffer();
    return buf.toString("utf-8");
  }

  async write(key: string, content: string): Promise<void> {
    await this.ensure();
    const blob = this.container.getBlockBlobClient(key);
    await blob.upload(content, Buffer.byteLength(content), {
      blobHTTPHeaders: { blobContentType: "application/json" }
    });
  }

  async delete(key: string): Promise<void> {
    await this.ensure();
    await this.container.getBlockBlobClient(key).deleteIfExists();
  }

  async list(prefix = ""): Promise<string[]> {
    await this.ensure();
    const keys: string[] = [];
    for await (const item of this.container.listBlobsFlat({ prefix })) {
      keys.push(item.name);
    }
    return keys;
  }
}

export function blobBackendAvailable(): boolean {
  return Boolean(process.env.AZURE_STORAGE_CONNECTION_STRING);
}
