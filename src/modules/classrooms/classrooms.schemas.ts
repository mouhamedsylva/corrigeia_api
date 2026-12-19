import { z } from 'zod';
import { nonEmptyText } from '../../common/validation/schemas.js';

export const LEVELS = ['6e', '5e', '4e', '3e', '2nde', '1re', 'Tle'] as const;

export const createClassroomSchema = z.object({
  name: nonEmptyText(60).describe('Intitulé, ex. « 4e B »'),
  level: z.enum(LEVELS),
  schoolYear: z
    .string()
    .regex(/^\d{4}-\d{4}$/, { error: 'année scolaire au format 2026-2027' })
    .refine((v) => Number(v.slice(5)) === Number(v.slice(0, 4)) + 1, {
      error: 'les deux années doivent se suivre',
    }),
});
export type CreateClassroomDto = z.infer<typeof createClassroomSchema>;

export const updateClassroomSchema = createClassroomSchema
  .partial()
  .extend({ archived: z.boolean().optional() });
export type UpdateClassroomDto = z.infer<typeof updateClassroomSchema>;

export const studentSchema = z.object({
  lastName: nonEmptyText(80),
  firstName: nonEmptyText(120),
});
export type StudentDto = z.infer<typeof studentSchema>;

export const bulkStudentsSchema = z.object({
  students: z.array(studentSchema).min(1).max(200),
});
export type BulkStudentsDto = z.infer<typeof bulkStudentsSchema>;

export const updateStudentSchema = studentSchema.partial();
export type UpdateStudentDto = z.infer<typeof updateStudentSchema>;

export const matchNameSchema = z.object({
  name: nonEmptyText(200).describe('Nom tel que lu sur la copie'),
});
export type MatchNameDto = z.infer<typeof matchNameSchema>;
