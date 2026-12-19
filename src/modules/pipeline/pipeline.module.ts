import { Module } from '@nestjs/common';
import { AiModule } from '../ai/ai.module.js';
import { AssessmentsModule } from '../assessments/assessments.module.js';
import { GradingModule } from '../grading/grading.module.js';
import { AutoGradingService } from './auto-grading.service.js';
import { BullJobQueue, BullWorker } from './bullmq.js';
import { CaptureService } from './capture.service.js';
import { ExtractionService } from './extraction.service.js';
import { JobQueue } from './job-queue.js';
import { JobRunner } from './job-runner.js';
import { PipelineController } from './pipeline.controller.js';
import { QuotaService } from './quota.service.js';

/** From the photo to the proposed marks: upload, queue, AI. */
@Module({
  imports: [AiModule, AssessmentsModule, GradingModule],
  controllers: [PipelineController],
  providers: [
    QuotaService,
    ExtractionService,
    AutoGradingService,
    CaptureService,
    JobRunner,
    { provide: JobQueue, useClass: BullJobQueue },
    BullWorker,
  ],
})
export class PipelineModule {}
