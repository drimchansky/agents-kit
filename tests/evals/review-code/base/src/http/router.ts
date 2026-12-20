import { createHash, timingSafeEqual } from "node:crypto";
import type { Logger } from "../deps.ts";
import { AppError } from "../domain/errors.ts";

export interface IncomingRequest {
  readonly method: string;
  readonly path: string;
  readonly query: URLSearchParams;
  readonly headers: Readonly<Record<string, string | undefined>>;
  readonly body: Buffer;
}

export interface HttpRequest extends IncomingRequest {
  readonly params: Readonly<Record<string, string>>;
}

export interface HttpResponse {
  readonly status: number;
  readonly body: unknown;
  readonly headers?: Readonly<Record<string, string>>;
}

export type Handler = (request: HttpRequest) => Promise<HttpResponse>;

export interface Route {
  readonly method: string;
  readonly path: string;
  readonly handler: Handler;
  readonly open?: boolean;
}

export interface RouterOptions {
  readonly apiKeys: readonly string[];
  readonly log: Logger;
}

function digest(value: string): Buffer {
  return createHash("sha256").update(value).digest();
}

function matchPath(pattern: readonly string[], path: readonly string[]): Record<string, string> | null {
  if (pattern.length !== path.length) return null;
  const params: Record<string, string> = {};
  for (let index = 0; index < pattern.length; index += 1) {
    const segment = pattern[index];
    if (segment.startsWith(":")) {
      if (path[index] === "") return null;
      params[segment.slice(1)] = path[index];
    } else if (segment !== path[index]) {
      return null;
    }
  }
  return params;
}

function decodeSegments(path: string): string[] | null {
  try {
    return path.split("/").map(segment => decodeURIComponent(segment));
  } catch {
    return null;
  }
}

export function errorResponse(error: AppError): HttpResponse {
  return { status: error.status, body: { error: { code: error.code, message: error.message, details: error.details } } };
}

export function createRouter(routes: readonly Route[], options: RouterOptions): (request: IncomingRequest) => Promise<HttpResponse> {
  const compiled = routes.map(route => ({ route, segments: route.path.split("/") }));
  const keyDigests = options.apiKeys.map(digest);

  function authorized(request: IncomingRequest): boolean {
    const given = digest(request.headers["x-api-key"] ?? "");
    let match = false;
    for (const key of keyDigests) match = timingSafeEqual(key, given) || match;
    return match;
  }

  return async request => {
    try {
      const segments = decodeSegments(request.path);
      if (!segments) throw new AppError("bad_request", "the path is not valid percent-encoding");
      const candidates = compiled.flatMap(entry => {
        const params = matchPath(entry.segments, segments);
        return params ? [{ route: entry.route, params }] : [];
      });
      if (candidates.length === 0) throw new AppError("not_found", `no route for ${request.path}`);
      const found = candidates.find(candidate => candidate.route.method === request.method);
      if (!found) {
        const allow = candidates.map(candidate => candidate.route.method).join(", ");
        return { ...errorResponse(new AppError("method_not_allowed", `${request.method} is not allowed here`)), headers: { allow } };
      }
      if (!found.route.open && !authorized(request)) throw new AppError("unauthorized", "a valid x-api-key header is required");
      return await found.route.handler({ ...request, params: found.params });
    } catch (error) {
      if (error instanceof AppError) return errorResponse(error);
      options.log("http.unhandled", { method: request.method, path: request.path, error: error instanceof Error ? error.stack : String(error) });
      return errorResponse(new AppError("internal", "the request could not be completed"));
    }
  };
}
