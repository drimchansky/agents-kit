export type ErrorCode =
  | "bad_request"
  | "unauthorized"
  | "not_found"
  | "method_not_allowed"
  | "conflict"
  | "fingerprint_mismatch"
  | "import_not_confirmable"
  | "insufficient_stock"
  | "location_archived"
  | "location_in_use"
  | "stock_not_placed"
  | "import_too_large"
  | "invalid_csv"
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
  insufficient_stock: 409,
  location_archived: 409,
  location_in_use: 409,
  stock_not_placed: 409,
  import_too_large: 413,
  invalid_csv: 422,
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
