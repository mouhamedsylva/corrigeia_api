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
  Query,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import {
  type AuthUser,
  CurrentUser,
} from '../../common/auth/current-user.decorator.js';
import { uuidParam } from '../../common/validation/schemas.js';
import {
  type BulkStudentsDto,
  bulkStudentsSchema,
  type CreateClassroomDto,
  createClassroomSchema,
  type MatchNameDto,
  matchNameSchema,
  type StudentDto,
  studentSchema,
  type UpdateClassroomDto,
  updateClassroomSchema,
  type UpdateStudentDto,
  updateStudentSchema,
} from './classrooms.schemas.js';
import { ClassroomsService } from './classrooms.service.js';

const listQuery = z.object({
  includeArchived: z.stringbool().default(false),
});

@ApiTags('Classes et élèves')
@Controller()
export class ClassroomsController {
  constructor(private readonly classrooms: ClassroomsService) {}

  @Get('classrooms')
  list(
    @CurrentUser() user: AuthUser,
    @Query({ schema: listQuery }) query: z.infer<typeof listQuery>,
  ) {
    return this.classrooms.list(user.id, query.includeArchived);
  }

  @Post('classrooms')
  create(
    @CurrentUser() user: AuthUser,
    @Body({ schema: createClassroomSchema }) dto: CreateClassroomDto,
  ) {
    return this.classrooms.create(user.id, dto);
  }

  @Get('classrooms/:id')
  get(
    @CurrentUser() user: AuthUser,
    @Param('id', { schema: uuidParam }) id: string,
  ) {
    return this.classrooms.get(user.id, id);
  }

  @Patch('classrooms/:id')
  update(
    @CurrentUser() user: AuthUser,
    @Param('id', { schema: uuidParam }) id: string,
    @Body({ schema: updateClassroomSchema }) dto: UpdateClassroomDto,
  ) {
    return this.classrooms.update(user.id, id, dto);
  }

  @Delete('classrooms/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(
    @CurrentUser() user: AuthUser,
    @Param('id', { schema: uuidParam }) id: string,
  ) {
    return this.classrooms.remove(user.id, id);
  }

  @Get('classrooms/:id/students')
  listStudents(
    @CurrentUser() user: AuthUser,
    @Param('id', { schema: uuidParam }) id: string,
  ) {
    return this.classrooms.listStudents(user.id, id);
  }

  @Post('classrooms/:id/students')
  addStudent(
    @CurrentUser() user: AuthUser,
    @Param('id', { schema: uuidParam }) id: string,
    @Body({ schema: studentSchema }) dto: StudentDto,
  ) {
    return this.classrooms.addStudents(user.id, id, dto).then(([s]) => s);
  }

  /** Imports a class list in one call (up to 200 students). */
  @Post('classrooms/:id/students/bulk')
  addStudents(
    @CurrentUser() user: AuthUser,
    @Param('id', { schema: uuidParam }) id: string,
    @Body({ schema: bulkStudentsSchema }) dto: BulkStudentsDto,
  ) {
    return this.classrooms.addStudents(user.id, id, dto);
  }

  /** Finds the student whose name matches the one read on a copy. */
  @Post('classrooms/:id/students/match')
  @HttpCode(HttpStatus.OK)
  match(
    @CurrentUser() user: AuthUser,
    @Param('id', { schema: uuidParam }) id: string,
    @Body({ schema: matchNameSchema }) dto: MatchNameDto,
  ) {
    return this.classrooms.match(user.id, id, dto.name);
  }

  @Patch('students/:id')
  updateStudent(
    @CurrentUser() user: AuthUser,
    @Param('id', { schema: uuidParam }) id: string,
    @Body({ schema: updateStudentSchema }) dto: UpdateStudentDto,
  ) {
    return this.classrooms.updateStudent(user.id, id, dto);
  }

  @Delete('students/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  removeStudent(
    @CurrentUser() user: AuthUser,
    @Param('id', { schema: uuidParam }) id: string,
  ) {
    return this.classrooms.removeStudent(user.id, id);
  }
}
