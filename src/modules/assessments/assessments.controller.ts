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
import {
  type CreateAssessmentDto,
  createAssessmentSchema,
  type SaveRubricDto,
  saveRubricSchema,
  type UpdateAssessmentDto,
  updateAssessmentSchema,
} from './assessments.schemas.js';
import { AssessmentsService } from './assessments.service.js';

@ApiTags('Devoirs et barèmes')
@Controller()
export class AssessmentsController {
  constructor(private readonly assessments: AssessmentsService) {}

  /** Every assessment of the teacher, most recent first, with its progress. */
  @Get('assessments')
  overview(@CurrentUser() user: AuthUser) {
    return this.assessments.overview(user.id);
  }

  @Get('classrooms/:id/assessments')
  list(
    @CurrentUser() user: AuthUser,
    @Param('id', { schema: uuidParam }) classroomId: string,
  ) {
    return this.assessments.list(user.id, classroomId);
  }

  @Post('classrooms/:id/assessments')
  create(
    @CurrentUser() user: AuthUser,
    @Param('id', { schema: uuidParam }) classroomId: string,
    @Body({ schema: createAssessmentSchema }) dto: CreateAssessmentDto,
  ) {
    return this.assessments.create(user.id, classroomId, dto);
  }

  @Get('assessments/:id')
  get(
    @CurrentUser() user: AuthUser,
    @Param('id', { schema: uuidParam }) id: string,
  ) {
    return this.assessments.get(user.id, id);
  }

  @Patch('assessments/:id')
  update(
    @CurrentUser() user: AuthUser,
    @Param('id', { schema: uuidParam }) id: string,
    @Body({ schema: updateAssessmentSchema }) dto: UpdateAssessmentDto,
  ) {
    return this.assessments.update(user.id, id, dto);
  }

  @Delete('assessments/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(
    @CurrentUser() user: AuthUser,
    @Param('id', { schema: uuidParam }) id: string,
  ) {
    return this.assessments.remove(user.id, id);
  }

  /** Latest version of the marking scheme and answer key. */
  @Get('assessments/:id/rubric')
  getRubric(
    @CurrentUser() user: AuthUser,
    @Param('id', { schema: uuidParam }) id: string,
  ) {
    return this.assessments.getRubric(user.id, id);
  }

  /** Replaces the questions of the draft version (refused once locked). */
  @Put('assessments/:id/rubric')
  saveRubric(
    @CurrentUser() user: AuthUser,
    @Param('id', { schema: uuidParam }) id: string,
    @Body({ schema: saveRubricSchema }) dto: SaveRubricDto,
  ) {
    return this.assessments.saveRubric(user.id, id, dto);
  }

  /** Locks the draft. Required before grading any copy. */
  @Post('assessments/:id/rubric/lock')
  @HttpCode(HttpStatus.OK)
  lockRubric(
    @CurrentUser() user: AuthUser,
    @Param('id', { schema: uuidParam }) id: string,
  ) {
    return this.assessments.lockRubric(user.id, id, user.id);
  }

  /** Opens a new draft version, copied from the locked one. */
  @Post('assessments/:id/rubric/versions')
  newVersion(
    @CurrentUser() user: AuthUser,
    @Param('id', { schema: uuidParam }) id: string,
  ) {
    return this.assessments.newRubricVersion(user.id, id);
  }
}
