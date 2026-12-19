import { z } from 'zod';
import type { SaveRubricDto } from '../../assessments/assessments.schemas.js';
import { roundToStep, rubricTotal } from '../../grading/domain/scoring.js';

/** What the AI must answer for an exam sheet. */
export const examReadingSchema = z.object({
  questions: z.array(
    z.object({
      exercise: z
        .string()
        .nullable()
        .describe('Titre de l’exercice, ex. « Exercice 2 »'),
      label: z.string().describe('Numéro de la question, ex. « 2.b »'),
      prompt: z.string().describe('Énoncé complet de la question'),
      expectedAnswer: z
        .string()
        .describe('Réponse attendue, avec les variantes acceptables'),
      maxPoints: z.number(),
      pointsOnSheet: z
        .boolean()
        .describe('false si les points ne figurent pas sur l’épreuve'),
      steps: z
        .array(z.object({ label: z.string(), points: z.number() }))
        .describe('Étapes notées de la démarche ; vide si sans objet'),
      isBonus: z.boolean(),
    }),
  ),
  remarks: z
    .array(z.string())
    .describe('Ce que l’enseignant doit vérifier : passage illisible, etc.'),
});
export type ExamReading = z.infer<typeof examReadingSchema>;

/** Same fraction as the default rubric. */
const STEP = 0.25;
const MAX_QUESTIONS = 200;
const MAX_REMARKS = 20;
const cut = (text: string, max: number) => text.trim().slice(0, max).trim();

/**
 * Draft rubric built from the AI's reading, always valid for the rubric
 * editor, with the points the teacher should check before locking it.
 */
export function toDraftRubric(
  reading: ExamReading,
  maxScore: number,
): { rubric: SaveRubricDto; notes: string[] } {
  const notes: string[] = [];

  const questions = reading.questions.slice(0, MAX_QUESTIONS).map((q, i) => {
    const label = cut(q.label, 40) || String(i + 1);
    const maxPoints = Math.min(
      Math.max(roundToStep(q.maxPoints, STEP), STEP),
      maxScore,
    );
    if (!q.pointsOnSheet) {
      notes.push(
        `Question ${label} : points absents de l’épreuve, valeur proposée à vérifier.`,
      );
    } else if (maxPoints !== q.maxPoints) {
      notes.push(`Question ${label} : points ajustés à ${maxPoints}.`);
    }

    const steps = q.steps
      .slice(0, 20)
      .map((s) => ({
        label: cut(s.label, 120),
        points: roundToStep(s.points, STEP),
      }))
      .filter((s) => s.label && s.points > 0);
    const stepsTotal = steps.reduce((sum, s) => sum + s.points, 0);
    const keepSteps =
      steps.length > 0 && Math.abs(stepsTotal - maxPoints) < 1e-9;
    if (q.steps.length > 0 && !keepSteps) {
      notes.push(
        `Question ${label} : étapes retirées, leur somme ne donnait pas ${maxPoints}.`,
      );
    }

    return {
      exercise: cut(q.exercise ?? '', 120) || undefined,
      label,
      prompt: cut(q.prompt, 4000) || undefined,
      expectedAnswer: cut(q.expectedAnswer, 4000) || undefined,
      maxPoints,
      steps: keepSteps ? steps : undefined,
      isBonus: q.isBonus,
      allowNegative: false,
    };
  });

  const total = rubricTotal(questions.map((q) => ({ ...q, id: q.label })));
  if (total !== maxScore) {
    notes.push(
      `Le total proposé est de ${total} alors que le devoir est noté sur ${maxScore}.`,
    );
  }
  return {
    rubric: { pointStep: STEP, finalRoundingStep: STEP, questions },
    notes: [
      ...notes,
      ...reading.remarks.map((r) => cut(r, 500)).filter(Boolean),
    ].slice(0, MAX_REMARKS),
  };
}
