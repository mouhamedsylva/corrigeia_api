import { Inject, Injectable } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { DATABASE, type Database } from '../../database/database.js';
import { pages, submissions } from '../../database/schema/index.js';
import { AccessService } from '../access/access.service.js';
import { AssessmentsService } from '../assessments/assessments.service.js';
import { GradingService } from '../grading/grading.service.js';
import { PagesService } from '../pages/pages.service.js';
import { AutoGradingService } from './auto-grading.service.js';
import type { CaptureDto } from './pipeline.schemas.js';

/** Receives the photos of a copy and starts its grading. */
@Injectable()
export class CaptureService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly access: AccessService,
    private readonly assessments: AssessmentsService,
    private readonly grading: GradingService,
    private readonly pages: PagesService,
    private readonly autoGrading: AutoGradingService,
  ) {}

  /**
   * Safe to send again: with the same `captureId`, the copy already received
   * is returned. The photos are kept even when the AI cannot start (no quota
   * left, queue down); `aiStatus` and `aiError` tell the app what happened.
   */
  async capture(
    teacherId: string,
    assessmentId: string,
    dto: CaptureDto,
    files: readonly Buffer[],
  ) {
    await this.access.assessment(teacherId, assessmentId);
    const known = await this.find(assessmentId, dto.captureId);
    if (known) return this.grading.get(teacherId, known);
    // Checked before the photos are processed and uploaded.
    await this.assessments.lockedRubric(this.db, assessmentId);

    let id: string;
    try {
      id = await this.pages.store(
        `assessments/${assessmentId}/copies`,
        files,
        (photos) =>
          this.grading.register(
            teacherId,
            assessmentId,
            dto,
            async (tx, submissionId) => {
              await tx
                .insert(pages)
                .values(
                  photos.map((p) => ({ ...p, assessmentId, submissionId })),
                );
            },
          ),
      );
    } catch (error) {
      // The same capture arrived twice at once: the other request won.
      const winner = await this.find(assessmentId, dto.captureId);
      if (winner) return this.grading.get(teacherId, winner);
      throw error;
    }

    await this.autoGrading.start(teacherId, id);
    return this.grading.get(teacherId, id);
  }

  private async find(assessmentId: string, captureId: string) {
    const [row] = await this.db
      .select({ id: submissions.id })
      .from(submissions)
      .where(
        and(
          eq(submissions.assessmentId, assessmentId),
          eq(submissions.captureId, captureId),
        ),
      );
    return row?.id;
  }
}
