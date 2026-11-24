export type DataErrorCode =
  | 'not_found'
  | 'invalid_input'
  | 'invalid_transition'
  | 'reason_required'
  | 'duplicate'
  | 'fixture_busy';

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
