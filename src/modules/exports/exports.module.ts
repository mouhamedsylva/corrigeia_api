import {
  Controller,
  Get,
  Module,
  Param,
  Res,
  StreamableFile,
} from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import {
  type AuthUser,
  CurrentUser,
} from '../../common/auth/current-user.decorator.js';
import { uuidParam } from '../../common/validation/schemas.js';
import { GradebookService } from '../grading/gradebook.service.js';
import { GradingModule } from '../grading/grading.module.js';
import { gradebookPdf } from './gradebook-pdf.js';
import { fileName } from './gradebook-view.js';
import { gradebookXlsx } from './gradebook-xlsx.js';

const XLSX =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const PDF = 'application/pdf';

const fileResponse = (type: string) =>
  ApiOkResponse({
    content: { [type]: { schema: { type: 'string', format: 'binary' } } },
  });

@ApiTags('Exports')
@Controller('assessments/:id')
export class ExportsController {
  constructor(private readonly gradebook: GradebookService) {}

  /** The class mark sheet as an Excel workbook. */
  @Get('export.xlsx')
  @fileResponse(XLSX)
  async xlsx(
    @CurrentUser() user: AuthUser,
    @Param('id', { schema: uuidParam }) id: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    const book = await this.gradebook.get(user.id, id);
    response.attachment(fileName(book, 'xlsx'));
    return new StreamableFile(await gradebookXlsx(book), { type: XLSX });
  }

  /** The class mark sheet, ready to print. */
  @Get('export.pdf')
  @fileResponse(PDF)
  async pdf(
    @CurrentUser() user: AuthUser,
    @Param('id', { schema: uuidParam }) id: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    const book = await this.gradebook.get(user.id, id);
    response.attachment(fileName(book, 'pdf'));
    return new StreamableFile(await gradebookPdf(book), { type: PDF });
  }
}

@Module({ imports: [GradingModule], controllers: [ExportsController] })
export class ExportsModule {}
