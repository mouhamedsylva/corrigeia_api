/** A job failure with a stable code, shown to the teacher by the app. */
export class PipelineError extends Error {
  constructor(
    readonly code: 'ai_refused' | 'ai_unusable_answer' | 'no_question_found',
    readonly retryable = false,
  ) {
    super(code);
  }
}
