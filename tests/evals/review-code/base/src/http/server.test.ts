import assert from "node:assert/strict";
import type { IncomingMessage, ServerResponse } from "node:http";
import { Readable } from "node:stream";
import { test } from "node:test";
import type { HttpResponse, IncomingRequest } from "./router.ts";
import { createHttpServer } from "./server.ts";

interface Sent {
  readonly status: number;
  readonly body: unknown;
}

const echo = async (request: IncomingRequest): Promise<HttpResponse> => ({
  status: 200,
  body: { path: request.path, limit: request.query.get("limit") },
});

function answer(target: string): Promise<Sent> {
  return new Promise((resolve, reject) => {
    const message = Object.assign(Readable.from([]), { url: target, method: "GET", headers: {} });
    let status = 0;
    const response = {
      writeHead(code: number) {
        status = code;
      },
      end(payload: string) {
        resolve({ status, body: JSON.parse(payload) });
      },
    };
    try {
      createHttpServer(echo).emit("request", message as unknown as IncomingMessage, response as unknown as ServerResponse);
    } catch (error) {
      reject(error);
    }
  });
}

test("passes the path and the query of a request to the route", async () => {
  assert.deepEqual(await answer("/warehouses/north/items?limit=5"), { status: 200, body: { path: "/warehouses/north/items", limit: "5" } });
});

test("answers 400 for a request target that cannot be read as a path", async () => {
  const sent = await answer("//");
  assert.equal(sent.status, 400);
  assert.equal((sent.body as { error: { code: string } }).error.code, "bad_request");
});
