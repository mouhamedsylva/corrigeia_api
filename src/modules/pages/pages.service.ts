import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { unprocessable } from '../../common/http/errors.js';
import {
  DATABASE,
  type Database,
  type DbExecutor,
} from '../../database/database.js';
import { assessments, type Page, pages } from '../../database/schema/index.js';
import { ObjectStorage } from '../../storage/object-storage.js';
import { normalizePhoto } from './photo.js';

/** Life of a link to a photo. */
const LINK_SECONDS = 600;

export interface StoredPhoto {
  position: number;
  storageKey: string;
  bytes: number;
  width: number;
  height: number;
}

/** Photos of exam sheets and copies: files in the object storage, rows in the database. */
@Injectable()
export class PagesService {
  private readonly logger = new Logger(PagesService.name);

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly storage: ObjectStorage,
  ) {}

  /**
   * Cleans and uploads the photos, then lets `save` write the rows. If
   * anything fails, the uploaded files are removed: no orphan is left behind.
   */
  async store<T>(
    folder: string,
    files: readonly Buffer[],
    save: (photos: StoredPhoto[]) => Promise<T>,
  ): Promise<T> {
    if (files.length === 0) {
      throw unprocessable('no_pages', 'Ajoutez au moins une photo.');
    }
    const stored: StoredPhoto[] = [];
    try {
      for (const [position, file] of files.entries()) {
        const photo = await normalizePhoto(file);
        const storageKey = `${folder}/${crypto.randomUUID()}.jpg`;
        // Listed before the upload, so that a failed upload is cleaned too.
        stored.push({
          position,
          storageKey,
          bytes: photo.data.length,
          width: photo.width,
          height: photo.height,
        });
        await this.storage.put(storageKey, photo.data, 'image/jpeg');
      }
      return await save(stored);
    } catch (error) {
      await this.discard(stored.map((p) => p.storageKey));
      throw error;
    }
  }

  ofSubmission(submissionId: string, db: DbExecutor = this.db) {
    return db
      .select()
      .from(pages)
      .where(eq(pages.submissionId, submissionId))
      .orderBy(asc(pages.position));
  }

  ofExam(assessmentId: string, db: DbExecutor = this.db) {
    return db
      .select()
      .from(pages)
      .where(
        and(eq(pages.assessmentId, assessmentId), isNull(pages.submissionId)),
      )
      .orderBy(asc(pages.position));
  }

  /** Every file of a class, read before deleting the class. */
  async keysOfClassroom(classroomId: string): Promise<string[]> {
    const rows = await this.db
      .select({ key: pages.storageKey })
      .from(pages)
      .innerJoin(assessments, eq(assessments.id, pages.assessmentId))
      .where(eq(assessments.classroomId, classroomId));
    return rows.map((r) => r.key);
  }

  withLinks(rows: readonly Page[]) {
    const expiresAt = new Date(Date.now() + LINK_SECONDS * 1000);
    return Promise.all(
      rows.map(async (p) => ({
        id: p.id,
        position: p.position,
        width: p.width,
        height: p.height,
        url: await this.storage.temporaryUrl(p.storageKey, LINK_SECONDS),
        expiresAt,
      })),
    );
  }

  load(rows: readonly Page[]): Promise<Buffer[]> {
    return Promise.all(rows.map((p) => this.storage.get(p.storageKey)));
  }

  /** Deletes files whose rows are gone. A failure is logged, never shown to the teacher. */
  async discard(keys: readonly string[]): Promise<void> {
    if (keys.length === 0) return;
    try {
      await this.storage.delete(keys);
    } catch (error) {
      this.logger.error({ error, keys }, 'Photos non supprimées du stockage');
    }
  }
}
