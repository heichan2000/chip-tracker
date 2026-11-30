export type DataErrorCode =
  | 'not_found'
  | 'invalid_input'
  | 'invalid_transition'
  | 'reason_required'
  | 'duplicate'
  | 'fixture_busy'
  /** No operator is picked on this device: show Who's logging? first. */
  | 'operator_required';

/** Thrown by every adapter command for a reason the UI can show. Nothing was written. */
export class DataError extends Error {
  readonly code: DataErrorCode;
  constructor(code: DataErrorCode, message: string) {
    super(message);
    this.name = 'DataError';
    this.code = code;
  }
}

export function fail(code: DataErrorCode, message: string): never {
  throw new DataError(code, message);
}
