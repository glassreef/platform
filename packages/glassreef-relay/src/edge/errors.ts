/** Error carrying the HTTP status and machine-readable code the edge returns to clients. */
export class EdgeError extends Error {
  readonly status: number;
  readonly code: string;
  readonly extra: Readonly<Record<string, unknown>>;

  constructor(status: number, code: string, extra: Readonly<Record<string, unknown>> = {}) {
    super(code);
    this.name = 'EdgeError';
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

/** Thrown at startup when the edge is partly configured. The relay must not start in that state. */
export class EdgeConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EdgeConfigError';
  }
}
