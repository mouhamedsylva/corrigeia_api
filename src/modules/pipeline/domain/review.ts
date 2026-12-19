import { z } from 'zod';
import {
  roundToStep,
  type ScorableQuestion,
} from '../../grading/domain/scoring.js';

/** What the AI must answer for one copy. Questions are numbered from 1. */
export const copyReadingSchema = z.object({
  studentName: z
    .string()
    .nullable()
    .describe('Nom et prénom écrits par l’élève, ou null si absents'),
  questions: z.array(
    z.object({
      number: z.number().int().describe('Numéro de la question dans le barème'),
      transcription: z
        .string()
        .describe('Réponse de l’élève, recopiée fidèlement ; vide si absente'),
      legible: z
        .boolean()
        .describe('false si la réponse est présente mais illisible'),
      justification: z
        .string()
        .describe('Pourquoi ces points, en une ou deux phrases courtes'),
      points: z.number(),
      confidence: z.enum(['high', 'medium', 'low']),
    }),
  ),
});
export type CopyReading = z.infer<typeof copyReadingSchema>;

export type FlagReason =
  'missing' | 'illegible' | 'points_adjusted' | 'low_confidence';

export interface ProposedScore {
  questionId: string;
  /** Null when the AI cannot propose points: the teacher must grade. */
  points: number | null;
  transcription: string | null;
  justification: string | null;
  confidence: 'high' | 'medium' | 'low';
  flagReason: FlagReason | null;
}

const MAX_TEXT = 4000;

/**
 * Turns the AI's answer into proposals that respect the marking scheme. The
 * AI's word is never trusted on its own: points outside the limits are
 * brought back inside and flagged for the teacher.
 */
export function reviewReading(
  reading: CopyReading,
  questions: readonly ScorableQuestion[],
  pointStep: number,
): ProposedScore[] {
  const byNumber = new Map(reading.questions.map((q) => [q.number, q]));
  return questions.map((question, index) => {
    const read = byNumber.get(index + 1);
    if (!read) {
      return {
        questionId: question.id,
        points: null,
        transcription: null,
        justification: null,
        confidence: 'low',
        flagReason: 'missing',
      };
    }
    const base = {
      questionId: question.id,
      transcription: read.transcription.slice(0, MAX_TEXT) || null,
      justification: read.justification.slice(0, MAX_TEXT) || null,
    };
    if (!read.legible) {
      return {
        ...base,
        points: null,
        confidence: 'low',
        flagReason: 'illegible',
      };
    }
    const min = question.allowNegative ? -question.maxPoints : 0;
    const inside = Math.min(Math.max(read.points, min), question.maxPoints);
    const points = roundToStep(inside, pointStep);
    const adjusted = inside !== read.points;
    return {
      ...base,
      points,
      confidence: adjusted ? 'low' : read.confidence,
      flagReason: adjusted
        ? 'points_adjusted'
        : read.confidence === 'low'
          ? 'low_confidence'
          : null,
    };
  });
}

/** A copy with at least one doubtful question deserves a second reading. */
export const isUncertain = (scores: readonly ProposedScore[]): boolean =>
  scores.some((s) => s.flagReason !== null);
