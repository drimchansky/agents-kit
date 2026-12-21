export type ErrorCode =
  | "bad_request"
  | "unauthorized"
  | "not_found"
  | "method_not_allowed"
  | "conflict"
  | "fingerprint_mismatch"
  | "import_not_confirmable"
  | "import_too_large"
  | "invalid_csv"
  | "invalid_transfer"
  | "transfer_not_receivable"
  | "transfer_not_cancellable"
  | "supplier_unavailable"
  | "internal";

const STATUS: Readonly<Record<ErrorCode, number>> = {
  bad_request: 400,
  unauthorized: 401,
  not_found: 404,
  method_not_allowed: 405,
  conflict: 409,
  fingerprint_mismatch: 409,
  import_not_confirmable: 409,
  import_too_large: 413,
  invalid_csv: 422,
  invalid_transfer: 422,
  transfer_not_receivable: 409,
  transfer_not_cancellable: 409,
  supplier_unavailable: 502,
  internal: 500,
};

export type ErrorDetails = Readonly<Record<string, unknown>>;

export class AppError extends Error {
  readonly code: ErrorCode;
  readonly details: ErrorDetails;

  constructor(code: ErrorCode, message: string, details: ErrorDetails = {}) {
    super(message);
    this.name = "AppError";
    this.code = code;
    this.details = details;
  }

  get status(): number {
    return STATUS[this.code];
  }
}
