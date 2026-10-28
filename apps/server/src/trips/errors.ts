/** Rule violations found by the stores; the HTTP layer maps the kind to a status code. */
export type StoreErrorKind = 'not_found' | 'invalid' | 'conflict';

export class StoreError extends Error {
  constructor(
    readonly kind: StoreErrorKind,
    message: string,
  ) {
    super(message);
  }
}
