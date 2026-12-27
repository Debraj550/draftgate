export type FailureCode =
  | 'config'
  | 'setup_failed'
  | 'model_error'
  | 'model_stopped'
  | 'no_change'
  | 'checks_failed'
  | 'turn_limit'
  | 'token_limit'
  | 'stale_review'
  | 'cancelled'
  | 'internal'

/** A run that ended for a reason worth explaining to the person who started it. */
export class RunFailure extends Error {
  constructor(
    readonly code: FailureCode,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options)
    this.name = 'RunFailure'
  }
}
