import assert from "node:assert/strict";
import { test } from "node:test";
import { FakeDb } from "../testing/fake-db.ts";
import { NOW, WAREHOUSE, testDeps } from "../testing/fixtures.ts";
import { DeliveryFailed, FAILURE_THRESHOLD, deliverWebhook } from "./deliver.ts";
import { SIGNATURE_HEADER, sign, verify } from "./sign.ts";

const WRITTEN = "2026-03-02T09:29:40.000Z";

interface Sent {
  readonly url: string;
  readonly headers: Record<string, string>;
  readonly body: string;
}

function deliveryDb(delivery: Record<string, unknown> = {}, subscription: Record<string, unknown> = {}): FakeDb {
  return new FakeDb()
    .on(/FROM webhook_deliveries WHERE id = \$1$/, () => [
      { id: "del-1", subscription_id: "sub-1", event: "import.applied", payload: { importId: "imp-1" }, status: "pending", attempts: 0, created_at: WRITTEN, ...delivery },
    ])
    .on(/FROM webhook_subscriptions WHERE id = \$1$/, () => [
      { id: "sub-1", warehouse_id: WAREHOUSE.id, url: "https://erp.example/hooks/stock", secret: "s3cret", events: ["import.applied"], failure_count: 0, disabled_until: null, ...subscription },
    ])
    .on(/^UPDATE webhook_deliveries /, () => 1)
    .on(/^UPDATE webhook_subscriptions /, () => 1);
}

function answering(status: number | Error, sent: Sent[]): typeof fetch {
  return async (url, init) => {
    sent.push({ url: String(url), headers: init?.headers as Record<string, string>, body: String(init?.body) });
    if (status instanceof Error) throw status;
    return new Response(null, { status });
  };
}

test("a 2xx answer marks the delivery delivered and clears the failure count", async () => {
  const sent: Sent[] = [];
  const db = deliveryDb();
  assert.equal(await deliverWebhook(testDeps(db, { fetch: answering(204, sent) }), "del-1"), "delivered");

  assert.equal(sent[0].url, "https://erp.example/hooks/stock");
  assert.deepEqual(JSON.parse(sent[0].body), { id: "del-1", event: "import.applied", occurredAt: WRITTEN, data: { importId: "imp-1" } });
  const nowSeconds = Math.floor(NOW.getTime() / 1000);
  assert.equal(verify("s3cret", sent[0].headers[SIGNATURE_HEADER], sent[0].body, nowSeconds), true);
  assert.deepEqual(db.matching(/^UPDATE webhook_deliveries /)[0].params, ["del-1", "delivered", 204, NOW]);
  assert.match(db.matching(/^UPDATE webhook_subscriptions /)[0].text, /failure_count = 0, disabled_until = NULL/);
});

test("an error answer and a network failure both count a failure and throw", async () => {
  for (const [answer, recorded] of [[500, 500], [new Error("connection reset"), null]] as const) {
    const db = deliveryDb();
    await assert.rejects(deliverWebhook(testDeps(db, { fetch: answering(answer, []) }), "del-1"), DeliveryFailed);
    assert.deepEqual(db.matching(/^UPDATE webhook_deliveries /)[0].params, ["del-1", "pending", recorded, NOW]);
    const failure = db.matching(/^UPDATE webhook_subscriptions /)[0];
    assert.deepEqual(failure.params, ["sub-1", FAILURE_THRESHOLD, new Date(NOW.getTime() + 15 * 60_000)]);
  }
});

test("a retry sends the body and the signature of the first attempt", async () => {
  const sent: Sent[] = [];
  await assert.rejects(deliverWebhook(testDeps(deliveryDb(), { fetch: answering(500, sent) }), "del-1"), DeliveryFailed);
  const later = testDeps(deliveryDb({ attempts: 1 }), { fetch: answering(204, sent), clock: () => new Date(NOW.getTime() + 30_000) });
  assert.equal(await deliverWebhook(later, "del-1"), "delivered");

  assert.equal(sent[1].body, sent[0].body);
  assert.equal(sent[1].headers[SIGNATURE_HEADER], sent[0].headers[SIGNATURE_HEADER]);
  assert.equal(sent[0].headers[SIGNATURE_HEADER], sign("s3cret", Math.floor(new Date(WRITTEN).getTime() / 1000), sent[0].body));
});

test("the last attempt marks the delivery abandoned", async () => {
  const db = deliveryDb();
  await assert.rejects(deliverWebhook(testDeps(db, { fetch: answering(503, []) }), "del-1", true), DeliveryFailed);
  assert.equal(db.matching(/^UPDATE webhook_deliveries /)[0].params[1], "abandoned");
});

test("a paused subscription fails without a request", async () => {
  const sent: Sent[] = [];
  const db = deliveryDb({}, { disabled_until: "2026-03-02T09:40:00.000Z" });
  await assert.rejects(deliverWebhook(testDeps(db, { fetch: answering(200, sent) }), "del-1"), /paused until/);
  assert.equal(sent.length, 0);
  assert.equal(db.matching(/^UPDATE/).length, 0);
});

test("a pause that has ended no longer blocks delivery", async () => {
  const db = deliveryDb({}, { disabled_until: "2026-03-02T09:00:00.000Z" });
  assert.equal(await deliverWebhook(testDeps(db, { fetch: answering(200, []) }), "del-1"), "delivered");
});

test("a delivery that is already settled, or whose subscription is gone, is skipped", async () => {
  const settled = deliveryDb({ status: "delivered" });
  assert.equal(await deliverWebhook(testDeps(settled), "del-1"), "skipped");

  const gone = new FakeDb()
    .on(/FROM webhook_deliveries WHERE id = \$1$/, () => [{ id: "del-1", subscription_id: "sub-1", event: "import.applied", payload: {}, status: "pending", attempts: 0, created_at: WRITTEN }])
    .on(/FROM webhook_subscriptions WHERE id = \$1$/);
  assert.equal(await deliverWebhook(testDeps(gone), "del-1"), "skipped");
});

test("verify refuses a changed body, another secret, an old timestamp, and a malformed header", () => {
  const header = sign("s3cret", 1_770_000_000, '{"a":1}');
  assert.equal(verify("s3cret", header, '{"a":1}', 1_770_000_100), true);
  assert.equal(verify("s3cret", header, '{"a":2}', 1_770_000_100), false);
  assert.equal(verify("other", header, '{"a":1}', 1_770_000_100), false);
  assert.equal(verify("s3cret", header, '{"a":1}', 1_770_000_400), false);
  assert.equal(verify("s3cret", "v1=abc", '{"a":1}', 1_770_000_100), false);
});
