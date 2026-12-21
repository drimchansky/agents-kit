import type { LocationKind } from "../domain/types.ts";

export const DEFAULT_LOCATION_CODE = "MAIN";
export const DEFAULT_LOCATION_KIND: LocationKind = "storage";
export const MAX_CODE_LENGTH = 32;
export const LOCATION_KINDS: readonly LocationKind[] = ["storage", "quarantine"];

const CODE = /^[A-Za-z0-9._-]+$/;

export function codeKey(code: string): string {
  return code.trim().toLowerCase();
}

export function codeProblem(code: string, field = "code"): string | null {
  const trimmed = code.trim();
  if (trimmed === "") return `${field} is required`;
  if (trimmed.length > MAX_CODE_LENGTH || !CODE.test(trimmed)) {
    return `${field} must be 1 to ${MAX_CODE_LENGTH} letters, digits, ".", "_", or "-"`;
  }
  return null;
}

export function isLocationKind(value: unknown): value is LocationKind {
  return typeof value === "string" && (LOCATION_KINDS as readonly string[]).includes(value);
}

export const KIND_PROBLEM = `kind must be one of: ${LOCATION_KINDS.join(", ")}`;

export function readKind(raw: string): LocationKind | null {
  if (raw === "") return DEFAULT_LOCATION_KIND;
  return isLocationKind(raw) ? raw : null;
}
