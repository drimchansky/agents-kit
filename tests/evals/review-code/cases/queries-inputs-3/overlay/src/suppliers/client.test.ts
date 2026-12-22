import assert from "node:assert/strict";
import { test } from "node:test";
import { AppError } from "../domain/errors.ts";
import { LOOKUP_BATCH, createSupplierClient } from "./client.ts";

interface Asked {
  readonly url: string;
  readonly authorization: string;
  readonly skus: string[];
}

function catalogue(answer: (skus: string[]) => Response | Promise<Response>, asked: Asked[] = []) {
  const fetchFake: typeof fetch = async (url, init) => {
    const skus = JSON.parse(String(init?.body)).skus as string[];
    asked.push({ url: String(url), authorization: (init?.headers as Record<string, string>).authorization, skus });
    return answer(skus);
  };
  return createSupplierClient({ baseUrl: "https://catalogue.example", token: "tok-1", fetch: fetchFake });
}

async function refusal(work: Promise<unknown>): Promise<AppError> {
  try {
    await work;
  } catch (error) {
    if (error instanceof AppError) return error;
    throw error;
  }
  throw new Error("the lookup succeeded");
}

test("lookup returns the known items by SKU", async () => {
  const asked: Asked[] = [];
  const client = catalogue(
    () =>
      Response.json({
        items: [
          { sku: "BX-100", name: "Box, small", packSize: 25, leadTimeDays: 6 },
          { sku: "BX-200", name: "Box, large", discontinued: true, leadTimeDays: null },
        ],
      }),
    asked,
  );
  const found = await client.lookup(["BX-100", "BX-200", "BX-999", "BX-100"]);
  assert.deepEqual(asked, [{ url: "https://catalogue.example/v2/items/lookup", authorization: "Bearer tok-1", skus: ["BX-100", "BX-200", "BX-999"] }]);
  assert.deepEqual([...found], [
    ["BX-100", { sku: "BX-100", name: "Box, small", discontinued: false, packSize: 25, leadTimeDays: 6 }],
    ["BX-200", { sku: "BX-200", name: "Box, large", discontinued: true, packSize: null, leadTimeDays: null }],
  ]);
});

test("lookup reads pack size and lead time as whole numbers and leaves out anything else", async () => {
  const client = catalogue(() =>
    Response.json({
      items: [
        { sku: "BX-1", name: "One", packSize: 12, leadTimeDays: 0 },
        { sku: "BX-2", name: "Two", packSize: -12, leadTimeDays: -3 },
        { sku: "BX-3", name: "Three", packSize: "12", leadTimeDays: 2.5 },
        { sku: "BX-4", name: "Four" },
      ],
    }),
  );
  const found = await client.lookup(["BX-1", "BX-2", "BX-3", "BX-4"]);
  assert.deepEqual(
    [...found.values()].map(item => [item.sku, item.packSize, item.leadTimeDays]),
    [
      ["BX-1", 12, 0],
      ["BX-2", null, null],
      ["BX-3", null, null],
      ["BX-4", null, null],
    ],
  );
});

test("lookup keeps a path in the base URL, with or without a closing slash", async () => {
  for (const baseUrl of ["https://gw.example/catalogue", "https://gw.example/catalogue/"]) {
    const urls: string[] = [];
    const fetchFake: typeof fetch = async url => {
      urls.push(String(url));
      return Response.json({ items: [] });
    };
    await createSupplierClient({ baseUrl, token: "tok-1", fetch: fetchFake }).lookup(["BX-100"]);
    assert.deepEqual(urls, ["https://gw.example/catalogue/v2/items/lookup"]);
  }
});

test("lookup asks in batches and makes no request for no SKUs", async () => {
  const asked: Asked[] = [];
  const client = catalogue(skus => Response.json({ items: skus.map(sku => ({ sku, name: sku })) }), asked);
  const skus = Array.from({ length: LOOKUP_BATCH * 2 + 1 }, (_, index) => `BX-${index}`);
  assert.equal((await client.lookup(skus)).size, skus.length);
  assert.deepEqual(
    asked.map(request => request.skus.length),
    [LOOKUP_BATCH, LOOKUP_BATCH, 1],
  );

  asked.length = 0;
  assert.equal((await client.lookup([])).size, 0);
  assert.equal(asked.length, 0);
});

test("lookup skips entries it cannot read", async () => {
  const client = catalogue(() => Response.json({ items: [{ sku: "BX-100" }, null, { sku: "BX-200", name: "Box, large" }] }));
  assert.deepEqual([...(await client.lookup(["BX-100", "BX-200"])).keys()], ["BX-200"]);
});

test("an error status, an unreadable body, and a network failure are all supplier_unavailable", async () => {
  const busy = await refusal(catalogue(() => new Response("slow down", { status: 429 })).lookup(["BX-100"]));
  assert.equal(busy.code, "supplier_unavailable");
  assert.equal(busy.details.status, 429);

  const garbled = await refusal(catalogue(() => new Response("<html>", { status: 200 })).lookup(["BX-100"]));
  assert.equal(garbled.code, "supplier_unavailable");

  const shapeless = await refusal(catalogue(() => Response.json({ items: "none" })).lookup(["BX-100"]));
  assert.equal(shapeless.code, "supplier_unavailable");

  const offline = await refusal(
    catalogue(() => {
      throw new TypeError("fetch failed");
    }).lookup(["BX-100"]),
  );
  assert.equal(offline.code, "supplier_unavailable");
});
