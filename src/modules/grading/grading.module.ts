import { Module } from '@nestjs/common';
import { AssessmentsModule } from '../assessments/assessments.module.js';
import { GradebookService } from './gradebook.service.js';
import { GradingController } from './grading.controller.js';
import { GradingService } from './grading.service.js';

@Module({
  imports: [AssessmentsModule],
  controllers: [GradingController],
  providers: [GradingService, GradebookService],
  exports: [GradingService, GradebookService],
})
export class GradingModule {}
