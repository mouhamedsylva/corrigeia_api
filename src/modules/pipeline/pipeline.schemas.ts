import { z } from 'zod';

export const captureSchema = z.object({
  captureId: z
    .uuid()
    .describe(
      'Identifiant créé par le téléphone : renvoyer la même capture ne crée pas de doublon',
    ),
  studentId: z.uuid().optional(),
});
export type CaptureDto = z.infer<typeof captureSchema>;

export const extractionSchema = z
  .object({
    replace: z
      .boolean()
      .default(false)
      .describe('Remplacer les questions déjà saisies'),
  })
  .prefault({});
export type ExtractionDto = z.infer<typeof extractionSchema>;
