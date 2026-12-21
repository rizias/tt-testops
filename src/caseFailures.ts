import { ApiError, AuthError, errorText } from './errors.js';

export interface CaseFailure {
  part: string;
  reason: string;
  unavailable: boolean;
  blocked?: boolean;
}

export function availabilityFailure(error: unknown): boolean {
  const cause = error instanceof AuthError ? error.cause : error;
  return (
    cause instanceof ApiError &&
    (cause.kind === 'network' || (cause.statusCode !== null && cause.statusCode >= 500 && cause.statusCode < 600))
  );
}

export function failedPart(part: string, error: unknown): CaseFailure {
  const unavailable = availabilityFailure(error);
  const cause = error instanceof AuthError ? error.cause : error;
  const missing = cause instanceof ApiError && cause.statusCode === 404;
  return { part, reason: errorText(error), unavailable, blocked: !unavailable && !missing };
}
