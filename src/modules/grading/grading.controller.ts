import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Put,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  type AuthUser,
  CurrentUser,
} from '../../common/auth/current-user.decorator.js';
import { uuidParam } from '../../common/validation/schemas.js';
import { GradebookService } from './gradebook.service.js';
import {
  type AssignStudentDto,
  assignStudentSchema,
  type CreateSubmissionDto,
  createSubmissionSchema,
  type SetScoreDto,
  setScoreSchema,
} from './grading.schemas.js';
import { GradingService } from './grading.service.js';

@ApiTags('Copies et notes')
@Controller()
export class GradingController {
  constructor(
    private readonly grading: GradingService,
    private readonly gradebook: GradebookService,
  ) {}

  /** Registers a copy. With only the name read on it, the student is matched automatically when sure. */
  @Post('assessments/:id/submissions')
  create(
    @CurrentUser() user: AuthUser,
    @Param('id', { schema: uuidParam }) assessmentId: string,
    @Body({ schema: createSubmissionSchema }) dto: CreateSubmissionDto,
  ) {
    return this.grading.create(user.id, assessmentId, dto);
  }

  @Get('assessments/:id/submissions')
  list(
    @CurrentUser() user: AuthUser,
    @Param('id', { schema: uuidParam }) assessmentId: string,
  ) {
    return this.grading.list(user.id, assessmentId);
  }

  /** The class gradebook with simple statistics. */
  @Get('assessments/:id/gradebook')
  getGradebook(
    @CurrentUser() user: AuthUser,
    @Param('id', { schema: uuidParam }) assessmentId: string,
  ) {
    return this.gradebook.get(user.id, assessmentId);
  }

  @Get('submissions/:id')
  get(
    @CurrentUser() user: AuthUser,
    @Param('id', { schema: uuidParam }) id: string,
  ) {
    return this.grading.get(user.id, id);
  }

  /** Assigns (or un-assigns) the copy to a student of the class. */
  @Patch('submissions/:id')
  assign(
    @CurrentUser() user: AuthUser,
    @Param('id', { schema: uuidParam }) id: string,
    @Body({ schema: assignStudentSchema }) dto: AssignStudentDto,
  ) {
    return this.grading.assignStudent(user.id, id, dto, user.id);
  }

  /** Sets the points of one question; the mark is recomputed at once. */
  @Put('submissions/:id/scores/:questionId')
  setScore(
    @CurrentUser() user: AuthUser,
    @Param('id', { schema: uuidParam }) id: string,
    @Param('questionId', { schema: uuidParam }) questionId: string,
    @Body({ schema: setScoreSchema }) dto: SetScoreDto,
  ) {
    return this.grading.setScore(user.id, id, questionId, dto, user.id);
  }

  /** The teacher's explicit validation. */
  @Post('submissions/:id/validate')
  @HttpCode(HttpStatus.OK)
  validate(
    @CurrentUser() user: AuthUser,
    @Param('id', { schema: uuidParam }) id: string,
  ) {
    return this.grading.validate(user.id, id, user.id);
  }

  @Delete('submissions/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(
    @CurrentUser() user: AuthUser,
    @Param('id', { schema: uuidParam }) id: string,
  ) {
    return this.grading.remove(user.id, id);
  }
}
