import { z } from 'zod';
import { pointsValue } from '../../common/validation/schemas.js';

export const createSubmissionSchema = z
  .object({
    studentId: z.uuid().optional(),
    detectedName: z
      .string()
      .trim()
      .min(1)
      .max(200)
      .optional()
      .describe('Nom lu sur la copie'),
  })
  .refine((v) => v.studentId || v.detectedName, {
    error: 'indiquez l’élève ou le nom lu sur la copie',
  });
export type CreateSubmissionDto = z.infer<typeof createSubmissionSchema>;

export const assignStudentSchema = z.object({
  studentId: z.uuid().nullable(),
});
export type AssignStudentDto = z.infer<typeof assignStudentSchema>;

export const setScoreSchema = z.object({
  points: pointsValue,
  justification: z.string().trim().max(1000).optional(),
});
export type SetScoreDto = z.infer<typeof setScoreSchema>;
