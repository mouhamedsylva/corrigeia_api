import {
  CreateBucketCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadBucketCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import {
  Injectable,
  Logger,
  type OnApplicationShutdown,
  type OnModuleInit,
} from '@nestjs/common';
import { AppConfig } from '../config/app-config.service.js';
import { ObjectStorage } from './object-storage.js';

/** S3 API limit for one DeleteObjects call. */
const DELETE_BATCH = 1000;

/** Any S3-compatible service: RustFS in development, AWS S3, R2, Scaleway… */
@Injectable()
export class S3ObjectStorage
  extends ObjectStorage
  implements OnModuleInit, OnApplicationShutdown
{
  private readonly logger = new Logger(S3ObjectStorage.name);
  private readonly bucket: string;
  private readonly client: S3Client;
  /** Signs links with the host the phone will use: the host is part of the signature. */
  private readonly publicClient: S3Client;

  constructor(private readonly config: AppConfig) {
    super();
    this.bucket = config.get('S3_BUCKET');
    const endpoint = config.get('S3_ENDPOINT');
    this.client = this.connect(endpoint);
    this.publicClient = this.connect(
      config.get('S3_PUBLIC_ENDPOINT') ?? endpoint,
    );
  }

  /** Creates the bucket in development. In production it must already exist. */
  async onModuleInit(): Promise<void> {
    if (this.config.isProduction) return;
    try {
      await this.client.send(new HeadBucketCommand({ Bucket: this.bucket }));
    } catch (error) {
      if ((error as { name?: string }).name !== 'NotFound') {
        this.logger.warn(
          `Stockage injoignable (${String(error)}) : les photos seront refusées.`,
        );
        return;
      }
      await this.client.send(new CreateBucketCommand({ Bucket: this.bucket }));
      this.logger.log(`Bucket « ${this.bucket} » créé`);
    }
  }

  onApplicationShutdown(): void {
    this.client.destroy();
    this.publicClient.destroy();
  }

  async put(key: string, body: Buffer, contentType: string): Promise<void> {
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: body,
        ContentType: contentType,
      }),
    );
  }

  async get(key: string): Promise<Buffer> {
    const { Body } = await this.client.send(
      new GetObjectCommand({ Bucket: this.bucket, Key: key }),
    );
    if (!Body) throw new Error(`Empty object: ${key}`);
    return Buffer.from(await Body.transformToByteArray());
  }

  async delete(keys: readonly string[]): Promise<void> {
    for (let i = 0; i < keys.length; i += DELETE_BATCH) {
      const { Errors } = await this.client.send(
        new DeleteObjectsCommand({
          Bucket: this.bucket,
          Delete: {
            Quiet: true,
            Objects: keys.slice(i, i + DELETE_BATCH).map((Key) => ({ Key })),
          },
        }),
      );
      if (Errors?.length) {
        throw new Error(`${Errors.length} object(s) could not be deleted`);
      }
    }
  }

  temporaryUrl(key: string, expiresInSeconds: number): Promise<string> {
    return getSignedUrl(
      this.publicClient,
      new GetObjectCommand({ Bucket: this.bucket, Key: key }),
      { expiresIn: expiresInSeconds },
    );
  }

  private connect(endpoint: string | undefined): S3Client {
    return new S3Client({
      region: this.config.get('S3_REGION'),
      ...(endpoint ? { endpoint, forcePathStyle: true } : {}),
      credentials: {
        accessKeyId: this.config.get('S3_ACCESS_KEY_ID'),
        secretAccessKey: this.config.get('S3_SECRET_ACCESS_KEY'),
      },
    });
  }
}
