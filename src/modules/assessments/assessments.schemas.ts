import { z } from 'zod';
import { nonEmptyText, pointsValue } from '../../common/validation/schemas.js';
import { isMultipleOf } from '../grading/domain/scoring.js';

export const createAssessmentSchema = z.object({
  title: nonEmptyText(120),
  subject: nonEmptyText(60).describe('Matière, ex. « Mathématiques »'),
  kind: z.enum(['devoir', 'composition', 'interrogation']).default('devoir'),
  maxScore: z.number().positive().max(100).multipleOf(0.25).default(20),
  heldOn: z.iso.date().optional().describe('Date du devoir (AAAA-MM-JJ)'),
});
export type CreateAssessmentDto = z.infer<typeof createAssessmentSchema>;

export const updateAssessmentSchema = createAssessmentSchema
  .partial()
  .extend({ status: z.enum(['grading', 'closed']).optional() });
export type UpdateAssessmentDto = z.infer<typeof updateAssessmentSchema>;

const STEPS = [0.25, 0.5, 1] as const;
const step = z.union(STEPS.map((s) => z.literal(s)));

const rubricStepSchema = z.object({
  label: nonEmptyText(120),
  points: pointsValue.positive(),
});

export const rubricQuestionSchema = z
  .object({
    exercise: z.string().trim().max(120).optional(),
    label: nonEmptyText(40).describe('Numéro de la question, ex. « 2.b »'),
    prompt: z.string().trim().max(4000).optional(),
    expectedAnswer: z.string().trim().max(4000).optional(),
    maxPoints: pointsValue.positive(),
    steps: z.array(rubricStepSchema).max(20).optional(),
    isBonus: z.boolean().default(false),
    allowNegative: z.boolean().default(false),
  })
  .refine(
    (q) =>
      !q.steps?.length ||
      Math.abs(q.steps.reduce((sum, s) => sum + s.points, 0) - q.maxPoints) <
        1e-9,
    {
      error: 'la somme des étapes doit égaler les points de la question',
      path: ['steps'],
    },
  );

export const saveRubricSchema = z
  .object({
    pointStep: step.default(0.25),
    finalRoundingStep: step.default(0.25),
    questions: z.array(rubricQuestionSchema).max(200),
  })
  .superRefine((rubric, ctx) => {
    rubric.questions.forEach((q, i) => {
      if (!isMultipleOf(q.maxPoints, rubric.pointStep)) {
        ctx.addIssue({
          code: 'custom',
          path: ['questions', i, 'maxPoints'],
          message: `doit être un multiple de ${rubric.pointStep}`,
        });
      }
    });
  });
export type SaveRubricDto = z.infer<typeof saveRubricSchema>;
