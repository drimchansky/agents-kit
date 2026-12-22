import type { IncomingMessage, Server, ServerResponse } from "node:http";
import { createServer } from "node:http";
import { AppError } from "../domain/errors.ts";
import type { HttpResponse, IncomingRequest } from "./router.ts";
import { errorResponse } from "./router.ts";

export const MAX_BODY_BYTES = 8 * 1024 * 1024;

async function readBody(message: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of message) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw new AppError("import_too_large", `a request body holds at most ${MAX_BODY_BYTES} bytes`);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function headerMap(message: IncomingMessage): Record<string, string | undefined> {
  const headers: Record<string, string | undefined> = {};
  for (const [name, value] of Object.entries(message.headers)) headers[name] = Array.isArray(value) ? value[0] : value;
  return headers;
}

function send(response: ServerResponse, result: HttpResponse): void {
  const payload = JSON.stringify(result.body);
  response.writeHead(result.status, {
    ...result.headers,
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(payload),
  });
  response.end(payload);
}

function requestUrl(message: IncomingMessage): URL {
  try {
    return new URL(message.url ?? "/", "http://localhost");
  } catch {
    throw new AppError("bad_request", "the request target cannot be read as a path");
  }
}

export function createHttpServer(route: (request: IncomingRequest) => Promise<HttpResponse>): Server {
  return createServer((message, response) => {
    readBody(message)
      .then(body => {
        const url = requestUrl(message);
        return route({ method: message.method ?? "GET", path: url.pathname, query: url.searchParams, headers: headerMap(message), body });
      })
      .catch(error => errorResponse(error instanceof AppError ? error : new AppError("internal", "the request could not be read")))
      .then(result => send(response, result));
  });
}
