import {
  applyDecorators,
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Put,
  UploadedFiles,
  UseInterceptors,
} from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import { ApiBody, ApiConsumes, ApiTags } from '@nestjs/swagger';
import {
  type AuthUser,
  CurrentUser,
} from '../../common/auth/current-user.decorator.js';
import { uuidParam } from '../../common/validation/schemas.js';
import { AccessService } from '../access/access.service.js';
import { PagesService } from '../pages/pages.service.js';
import { AutoGradingService } from './auto-grading.service.js';
import { CaptureService } from './capture.service.js';
import { ExtractionService } from './extraction.service.js';
import {
  type CaptureDto,
  captureSchema,
  type ExtractionDto,
  extractionSchema,
} from './pipeline.schemas.js';
import { QuotaService } from './quota.service.js';

const MAX_PAGES = 8;
const MAX_PHOTO_BYTES = 10 * 1024 * 1024;

/** `pages`: up to 8 photos of 10 MB, in page order. */
const PhotosUpload = (
  fields: Record<string, { type: string; format: string }> = {},
) =>
  applyDecorators(
    UseInterceptors(
      FilesInterceptor('pages', MAX_PAGES, {
        limits: { fileSize: MAX_PHOTO_BYTES, files: MAX_PAGES, fields: 10 },
      }),
    ),
    ApiConsumes('multipart/form-data'),
    ApiBody({
      schema: {
        type: 'object',
        required: ['pages'],
        properties: {
          pages: { type: 'array', items: { type: 'string', format: 'binary' } },
          ...fields,
        },
      },
    }),
  );

/** The only part of a Multer file used here: nothing the client declares is trusted. */
interface UploadedPhoto {
  buffer: Buffer;
}

const buffers = (files: UploadedPhoto[] | undefined) =>
  (files ?? []).map((f) => f.buffer);

@ApiTags('Photos et correction automatique')
@Controller()
export class PipelineController {
  constructor(
    private readonly access: AccessService,
    private readonly pages: PagesService,
    private readonly extraction: ExtractionService,
    private readonly captures: CaptureService,
    private readonly autoGrading: AutoGradingService,
    private readonly quota: QuotaService,
  ) {}

  /** Copies graded by the AI this month, and how many are left. */
  @Get('me/usage')
  usage(@CurrentUser() user: AuthUser) {
    return this.quota.usage(user.id);
  }

  /** Photos of the exam sheet, with links valid for a few minutes. */
  @Get('assessments/:id/exam-pages')
  examPages(
    @CurrentUser() user: AuthUser,
    @Param('id', { schema: uuidParam }) id: string,
  ) {
    return this.extraction.examPages(user.id, id);
  }

  /** Replaces the photos of the exam sheet. */
  @Put('assessments/:id/exam-pages')
  @PhotosUpload()
  saveExamPages(
    @CurrentUser() user: AuthUser,
    @Param('id', { schema: uuidParam }) id: string,
    @UploadedFiles() files?: UploadedPhoto[],
  ) {
    return this.extraction.saveExamPages(user.id, id, buffers(files));
  }

  /** Drafts the rubric from the exam photos, in the background. Follow `extractionStatus`. */
  @Post('assessments/:id/extraction')
  @HttpCode(HttpStatus.ACCEPTED)
  extract(
    @CurrentUser() user: AuthUser,
    @Param('id', { schema: uuidParam }) id: string,
    @Body({ schema: extractionSchema }) dto: ExtractionDto,
  ) {
    return this.extraction.request(user.id, id, dto.replace);
  }

  /** Receives a photographed copy and queues its grading. Safe to send again. */
  @Post('assessments/:id/captures')
  @PhotosUpload({
    captureId: { type: 'string', format: 'uuid' },
    studentId: { type: 'string', format: 'uuid' },
  })
  capture(
    @CurrentUser() user: AuthUser,
    @Param('id', { schema: uuidParam }) id: string,
    @Body({ schema: captureSchema }) dto: CaptureDto,
    @UploadedFiles() files?: UploadedPhoto[],
  ) {
    return this.captures.capture(user.id, id, dto, buffers(files));
  }

  /** Grades again the copies still on an earlier version of the rubric. */
  @Post('assessments/:id/regrade')
  @HttpCode(HttpStatus.ACCEPTED)
  regrade(
    @CurrentUser() user: AuthUser,
    @Param('id', { schema: uuidParam }) id: string,
  ) {
    return this.autoGrading.requestOutdated(user.id, id);
  }

  /** Grades (again) one copy, in the background. Follow `aiStatus`. */
  @Post('submissions/:id/grade')
  @HttpCode(HttpStatus.ACCEPTED)
  grade(
    @CurrentUser() user: AuthUser,
    @Param('id', { schema: uuidParam }) id: string,
  ) {
    return this.autoGrading.request(user.id, id);
  }

  /** Photos of a copy, with links valid for a few minutes. */
  @Get('submissions/:id/pages')
  async submissionPages(
    @CurrentUser() user: AuthUser,
    @Param('id', { schema: uuidParam }) id: string,
  ) {
    await this.access.submission(user.id, id);
    return this.pages.withLinks(await this.pages.ofSubmission(id));
  }
}
