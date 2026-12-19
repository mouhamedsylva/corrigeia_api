/** Private object storage for the photos. Objects are only read through short-lived links. */
export abstract class ObjectStorage {
  abstract put(key: string, body: Buffer, contentType: string): Promise<void>;
  abstract get(key: string): Promise<Buffer>;
  abstract delete(keys: readonly string[]): Promise<void>;
  /** A link the phone can open for a few minutes, without any credentials. */
  abstract temporaryUrl(key: string, expiresInSeconds: number): Promise<string>;
}
