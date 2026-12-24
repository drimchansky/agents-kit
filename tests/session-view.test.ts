import "./fixtures/compile-cache.ts";
import assert from "node:assert";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { chmodSync, closeSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { after, before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";

const SCRIPT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "scripts", "session-view.ts");
const TEST_ROOT = mkdtempSync(join(tmpdir(), "agents-kit-session-view-"));
const PERIOD = ["--since", "2026-03-10", "--until", "2026-03-12"];
const DAY_MS = 24 * 60 * 60 * 1000;
const BATCH_BYTES = 400 * 1024;
const PIPE_BUFFER_BYTES = 64 * 1024;
const MAX_BUFFER_BYTES = 64 * 1024 * 1024;
const TIMEOUT_MS = 30000;

interface Conversation {
  readonly id: string;
  readonly host: string;
  readonly project: string | null;
  readonly scripted: boolean;
  readonly startedAt: string;
  readonly durationMs: number;
  readonly tokens: number | null;
  readonly uncountedPaths: readonly string[];
  readonly members: readonly string[];
  readonly views: readonly { readonly file: string; readonly bytes: number }[];
}

interface Index {
  readonly since: string | null;
  readonly until: string | null;
  readonly totals: { readonly conversations: number; readonly scripted: number; readonly uncountedTranscripts: number };
  readonly scanned: number;
  readonly compressedFiles: number;
  readonly unreadablePaths: readonly string[];
  readonly unreadableDirs: readonly string[];
  readonly unrecognizedPaths: readonly string[];
  readonly unidentifiedPaths: readonly string[];
  readonly unknownTypes: Readonly<Record<string, number>>;
  readonly malformedRecords: number;
  readonly undatedRecords: number;
  readonly batches: readonly { readonly bytes: number; readonly views: readonly string[] }[];
  readonly conversations: readonly Conversation[];
}

after(() => rmSync(TEST_ROOT, { recursive: true, force: true }));

function run(args: readonly string[]) {
  const child = spawnSync(process.execPath, [SCRIPT, ...args], {
    encoding: "utf8", maxBuffer: MAX_BUFFER_BYTES, timeout: TIMEOUT_MS, env: { ...process.env, TZ: "Asia/Dubai" },
  });
  const index: Index = JSON.parse(child.stdout);
  return { status: child.status, stderr: child.stderr, index };
}

function read(root: string, args: readonly string[] = PERIOD): Index {
  const { status, stderr, index } = run([...args, root]);
  assert.strictEqual(status, 0, stderr);
  return index;
}

function corpus(name: string, files: Readonly<Record<string, readonly unknown[]>>): string {
  const root = join(TEST_ROOT, name);
  for (const [file, records] of Object.entries(files)) {
    const path = join(root, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, records.map((record) => typeof record === "string" ? record : JSON.stringify(record)).join("\n") + "\n");
  }
  return root;
}

function age(root: string, ...files: readonly string[]): void {
  const when = new Date("2026-03-01T00:00:00Z");
  for (const file of files) utimesSync(join(root, file), when, when);
}

function claude(type: "user" | "assistant", timestamp: string, content: unknown, extra: object = {}): object {
  const { id, usage, ...rest } = extra as { id?: string; usage?: object };
  return { type, sessionId: "s1", cwd: "/work/app", entrypoint: "cli", timestamp, message: { ...(id ? { id } : {}), ...(usage ? { usage } : {}), content }, ...rest };
}

function codex(type: string, payload: object, timestamp = "2026-03-11T09:00:00Z"): object {
  return { type, timestamp, payload };
}

function codexMeta(id: string, extra: object = {}, timestamp?: string): object {
  return codex("session_meta", { id, cwd: "/work/app", source: "cli", ...extra }, timestamp);
}

function codexMessage(role: string, text: string, timestamp?: string): object {
  return codex("response_item", { type: "message", role, content: [{ type: role === "assistant" ? "output_text" : "input_text", text }] }, timestamp);
}

function codexUsage(response: string, total: number, timestamp?: string): object {
  return codex("token_usage_record", { response_id: response, usage: { total_tokens: total }, thread_token_usage: { total_tokens: 999999 } }, timestamp);
}

test("Claude subagent files join their parent and add their tokens to it", () => {
  const usage = { input_tokens: 1, cache_creation_input_tokens: 10, cache_read_input_tokens: 100, output_tokens: 1000 };
  const child = { isSidechain: true, agentId: "a1" };
  const root = corpus("claude-group", {
    "app/s1/subagents/agent-a1.jsonl": [claude("assistant", "2026-03-11T09:02:00Z", [], { ...child, id: "m2", usage })],
    "app/s1.jsonl": [claude("user", "2026-03-11T09:00:00Z", "Build it"), claude("assistant", "2026-03-11T09:01:00Z", [], { id: "m1", usage })],
    "app/s2.jsonl": [{ ...claude("user", "2026-03-11T10:00:00Z", "Another"), sessionId: "s2" }],
  });
  const { conversations, scanned } = read(root);
  assert.strictEqual(scanned, 3);
  assert.deepStrictEqual(conversations.map(({ id, members, tokens, durationMs }) => ({ id, members, tokens, durationMs })), [
    { id: "c001", members: [join(root, "app/s1.jsonl"), join(root, "app/s1/subagents/agent-a1.jsonl")], tokens: 2222, durationMs: 120000 },
    { id: "c002", members: [join(root, "app/s2.jsonl")], tokens: 0, durationMs: 0 },
  ]);
  assert.deepStrictEqual([conversations[0].host, conversations[0].project, conversations[0].startedAt], ["claude", "/work/app", "2026-03-11T09:00:00.000Z"]);
});

test("a Codex child joins its parent thread, adds its total and leaves out copied history", () => {
  const root = corpus("codex-group", {
    "a-child.jsonl": [
      codexMeta("child", { source: { subagent: { thread_spawn: { parent_thread_id: "parent" } } } }, "2026-03-11T09:05:00Z"),
      codexMessage("user", "Copied request", "2026-03-11T09:05:00Z"),
      codexUsage("copied", 5000, "2026-03-11T09:05:00Z"),
      codexMessage("developer", "You are now a newly spawned child agent. History ends here.", "2026-03-11T09:05:00Z"),
      codexMessage("assistant", "Child work", "2026-03-11T09:06:00Z"),
      codexUsage("r2", 20, "2026-03-11T09:06:00Z"),
    ],
    "b-parent.jsonl": [codexMeta("parent"), codexMessage("user", "Request"), codexUsage("r1", 300)],
    "c-nameless.jsonl": [codex("session_meta", { parent_thread_id: "parent" }), codexMessage("user", "Unnamed", "2026-03-11T09:10:00Z"), codexUsage("r3", 7)],
  });
  const { conversations } = read(root);
  assert.deepStrictEqual(conversations.map(({ host, members, tokens, durationMs }) => ({ host, members, tokens, durationMs })), [
    { host: "codex", members: [join(root, "b-parent.jsonl"), join(root, "a-child.jsonl")], tokens: 320, durationMs: 360000 },
    { host: "codex", members: [join(root, "c-nameless.jsonl")], tokens: 7, durationMs: 0 },
  ]);
});

test("history copied into a Codex child ends at its last fork message, or where the child itself starts", () => {
  const forked = "You are now a newly spawned child agent.";
  const root = corpus("codex-copies", {
    "a-parent.jsonl": [codexMeta("parent"), codexMessage("user", "Request"), codexUsage("r1", 10)],
    "b-nested.jsonl": [
      codexMeta("nested", { parent_thread_id: "parent" }, "2026-03-11T09:05:00Z"), codexMeta("parent", {}, "2026-03-11T09:05:00.002Z"),
      codexMessage("developer", forked, "2026-03-11T09:05:00.002Z"), codexMessage("assistant", "Copied twice", "2026-03-11T09:05:00.002Z"),
      codexUsage("copied", 500, "2026-03-11T09:05:00.002Z"), codexMessage("developer", forked, "2026-03-11T09:05:00.002Z"),
      codexMessage("assistant", "Own work", "2026-03-11T09:06:00Z"), codexUsage("r2", 3, "2026-03-11T09:06:00Z"),
      codexMessage("user", `${forked} Why does the log say that?`, "2026-03-11T09:06:30Z"),
    ],
    "c-original-times.jsonl": [
      codexMeta("dated", { parent_thread_id: "parent" }, "2026-03-11T09:20:00Z"), codexMessage("user", "Copied request", "2026-03-11T08:00:00Z"),
      codexUsage("older", 700, "2026-03-11T08:01:00Z"), codexMessage("assistant", "Dated work", "2026-03-11T09:20:30Z"), codexUsage("r3", 4, "2026-03-11T09:20:30Z"),
    ],
  });
  const { index, texts } = views(root);
  assert.deepStrictEqual(index.conversations.map(({ startedAt, tokens }) => ({ startedAt, tokens })), [{ startedAt: "2026-03-11T09:00:00.000Z", tokens: 17 }]);
  assert.deepStrictEqual(texts["c001.txt"].split("\n").filter((row) => /^f[23]:/.test(row)), [
    "f2:7 assistant: Own work", `f2:9 user: ${forked} Why does the log say that?`, "f3:4 assistant: Dated work",
  ]);
});

test("Codex threads that name each other as parent stand alone", () => {
  const root = corpus("codex-cycle", {
    "a.jsonl": [codexMeta("a", { parent_thread_id: "b" }), codexMessage("user", "Go")],
    "b.jsonl": [codexMeta("b", { parent_thread_id: "a" }), codexMessage("user", "Go", "2026-03-11T09:01:00Z")],
  });
  assert.deepStrictEqual(read(root).conversations.map(({ members }) => members), [[join(root, "a.jsonl")], [join(root, "b.jsonl")]]);
});

test("a child active in the period keeps a parent whose own records fall outside it", () => {
  const root = corpus("quiet-parent", {
    "app/s1.jsonl": [claude("user", "2026-03-01T09:00:00Z", "Earlier", { entrypoint: "sdk-cli" })],
    "app/s1/subagents/agent-a1.jsonl": [claude("user", "2026-03-11T09:00:00Z", "Go", { isSidechain: true, agentId: "a1", entrypoint: "sdk-cli" })],
    "app/s3.jsonl": [{ ...claude("user", "2026-03-01T09:00:00Z", "Old"), sessionId: "s3" }],
  });
  const { conversations } = read(root);
  assert.deepStrictEqual(conversations.map(({ members, startedAt }) => ({ members, startedAt })), [
    { members: [join(root, "app/s1.jsonl"), join(root, "app/s1/subagents/agent-a1.jsonl")], startedAt: "2026-03-11T09:00:00.000Z" },
  ]);
});

test("transcripts last written before the period join their active conversation and stay out of the counts", () => {
  const child = (agentId: string, timestamp: string) => claude("user", timestamp, "Go", { isSidechain: true, agentId, entrypoint: "sdk-cli" });
  const thread = (id: string, parent: string | null, timestamp: string) => [
    codexMeta(id, parent === null ? {} : { parent_thread_id: parent }, timestamp), codexMessage("user", "Go", timestamp),
  ];
  const nested = "app/s1/subagents/workflows/wf_1";
  const stale = [
    `${nested}/agent-a7.jsonl`, `${nested}/journal.jsonl`, "app/s1.jsonl", "app/s1/subagents/agent-a0.jsonl", "app/s2.jsonl", "app/s2/subagents/agent-a9.jsonl",
    "rollout-root.jsonl", "rollout-middle.jsonl", "rollout-other.jsonl",
  ];
  const root = corpus("stale-members", {
    "app/s1.jsonl": [claude("user", "2026-02-27T09:00:00Z", "Start", { entrypoint: "sdk-cli" }), { type: "brand-new" }, "{not json"],
    "app/s1/subagents/agent-a0.jsonl": [child("a0", "2026-02-27T09:01:00Z")],
    "app/s1/subagents/agent-a1.jsonl": [child("a1", "2026-03-11T09:00:00Z")],
    [`${nested}/agent-a7.jsonl`]: [child("a7", "2026-02-27T09:02:00Z")],
    [`${nested}/agent-a8.jsonl`]: [claude("user", "2026-03-11T09:01:00Z", "Go", { sessionId: undefined, isSidechain: true, entrypoint: "sdk-cli" })],
    [`${nested}/journal.jsonl`]: [{ type: "started" }],
    "app/s2.jsonl": [claude("user", "2026-02-27T09:00:00Z", "Old", { sessionId: "s2" })],
    "app/s2/subagents/agent-a9.jsonl": [child("a9", "2026-02-27T09:00:00Z")],
    "rollout-root.jsonl": thread("root", null, "2026-02-27T09:00:00Z"),
    "rollout-middle.jsonl": thread("middle", "root", "2026-02-27T09:01:00Z"),
    "rollout-leaf.jsonl": thread("leaf", "middle", "2026-03-11T10:00:00Z"),
    "rollout-other.jsonl": thread("other", null, "2026-02-27T09:00:00Z"),
  });
  age(root, ...stale);
  const { conversations, scanned, unknownTypes, malformedRecords } = read(root);
  assert.deepStrictEqual(conversations.map(({ members, project, scripted }) => ({ members: members.map((path) => path.slice(root.length + 1)), project, scripted })), [
    {
      members: ["app/s1.jsonl", "app/s1/subagents/agent-a1.jsonl", `${nested}/agent-a8.jsonl`, "app/s1/subagents/agent-a0.jsonl", `${nested}/agent-a7.jsonl`],
      project: "/work/app", scripted: true,
    },
    { members: ["rollout-root.jsonl", "rollout-leaf.jsonl", "rollout-middle.jsonl"], project: "/work/app", scripted: false },
  ]);
  assert.deepStrictEqual([scanned, unknownTypes, malformedRecords], [3, {}, 0]);
});

test("a message queued while Claude works keeps its conversation in the period", () => {
  const root = corpus("queued-only", {
    "s1.jsonl": [
      claude("user", "2026-03-01T09:00:00Z", "Start"),
      { type: "attachment", sessionId: "s1", timestamp: "2026-03-11T09:00:00Z", attachment: { type: "queued_command", prompt: "Stop there", commandMode: "prompt" } },
    ],
  });
  assert.deepStrictEqual(read(root).conversations.map(({ startedAt }) => startedAt), ["2026-03-11T09:00:00.000Z"]);
});

test("compressed logs written since the period began are counted, not read", () => {
  const root = corpus("compressed", { "rollout-new.jsonl.zst": ["x"], "rollout-old.jsonl.zst": ["x"] });
  age(root, "rollout-old.jsonl.zst");
  const { compressedFiles, scanned, unreadablePaths } = read(root);
  assert.deepStrictEqual([compressedFiles, scanned, unreadablePaths], [1, 0, []]);
});

test("a log that moves, is compressed or is deleted during the run is read or counted once, and none is unreadable", () => {
  const thread = (id: string, extra: object = {}, timestamp?: string) => [codexMeta(id, extra, timestamp), codexMessage("user", "Go", timestamp)];
  const session = "0a1b2c3d-0000-4000-8000-000000000001";
  const root = corpus("vanishing/0a1b2c3d-0000-4000-8000-000000000002", {
    "sessions/rollout-early.jsonl": thread("early"), "sessions/rollout-late.jsonl": thread("late"), "sessions/rollout-raced.jsonl": thread("raced"),
    "sessions/rollout-packed.jsonl": thread("packed"), "sessions/rollout-twice.jsonl": thread("twice"), "archived/rollout-kept.jsonl": thread("kept"),
    "sessions/s1.jsonl": [claude("user", "2026-03-11T09:00:00Z", "Deleted")], "archived/rollout-restored.jsonl": thread("restored"),
    "sessions/rollout-shelved.jsonl.zst": ["x"], "sessions/rollout-dropped.jsonl.zst": ["x"], "sessions/new/journal.jsonl": [{ type: "started" }],
    [`sessions/old/${session}.jsonl`]: [claude("user", "2026-03-11T09:00:00Z", "Go", { sessionId: session })],
    [`sessions/old/${session}/subagents/agent-a1.jsonl`]: [claude("user", "2026-03-11T09:01:00Z", "Go", { sessionId: session, isSidechain: true, agentId: "a1" })],
    "sessions/rollout-parent.jsonl": thread("parent", { source: "exec", cwd: "/work/parent" }, "2026-02-27T09:00:00Z"), "archived/rollout-child.jsonl": thread("child", { parent_thread_id: "parent" }),
  });
  age(root, "sessions/rollout-parent.jsonl");
  const [sessions, archived] = [join(root, "sessions"), join(root, "archived")];
  const archive = (name: string, extension = "") => [`sessions/${name}`, `archived/${name}${extension}`];
  const listings = {
    [`${sessions} 1`]: [
      archive("rollout-early.jsonl"), archive("rollout-twice.jsonl", ".zst"), archive("rollout-shelved.jsonl.zst"), ["sessions/rollout-dropped.jsonl.zst", null],
      ["archived/rollout-restored.jsonl", "sessions/rollout-restored.jsonl"],
    ],
    [`${archived} 2`]: [
      archive("rollout-late.jsonl"), archive("rollout-packed.jsonl", ".zst"), archive("rollout-parent.jsonl"), ["sessions/s1.jsonl", null],
      [`sessions/old/${session}.jsonl`, `sessions/new/${session}.jsonl`], [`sessions/old/${session}`, `sessions/new/${session}`],
    ],
  };
  const reads = { [join(sessions, "rollout-raced.jsonl")]: [archive("rollout-raced.jsonl")] };
  const hook = `import fs from "node:fs";
    import { syncBuiltinESMExports } from "node:module";
    const [listings, reads] = ${JSON.stringify([listings, reads])};
    const listed = {};
    const play = (steps, key) => {
      for (const [from, to] of steps[key] ?? []) to ? fs.renameSync(${JSON.stringify(`${root}/`)} + from, ${JSON.stringify(`${root}/`)} + to) : fs.rmSync(${JSON.stringify(`${root}/`)} + from);
      delete steps[key];
    };
    const { readdirSync, readFileSync } = fs;
    fs.readdirSync = (dir, options) => {
      const entries = readdirSync(dir, options);
      listed[dir] = (listed[dir] ?? 0) + 1;
      play(listings, dir + " " + listed[dir]);
      return entries;
    };
    fs.readFileSync = (path, options) => {
      play(reads, path);
      return readFileSync(path, options);
    };
    syncBuiltinESMExports();`;
  const { status, stdout } = spawnSync(process.execPath, ["--import", `data:text/javascript,${encodeURIComponent(hook)}`, SCRIPT, ...PERIOD, sessions, archived], { encoding: "utf8" });
  const index: Index = JSON.parse(stdout);
  assert.deepStrictEqual([status, index.unreadablePaths, index.compressedFiles, index.scanned], [0, [], 3, 9]);
  const own = { project: "/work/app", scripted: false };
  assert.deepStrictEqual(index.conversations.map(({ members, project, scripted }) => ({ members: members.map((path) => path.slice(root.length + 1)), project, scripted })), [
    { members: ["archived/rollout-early.jsonl"], ...own }, { members: ["archived/rollout-kept.jsonl"], ...own }, { members: ["archived/rollout-late.jsonl"], ...own },
    { members: ["archived/rollout-parent.jsonl", "archived/rollout-child.jsonl"], project: "/work/parent", scripted: true }, { members: ["archived/rollout-raced.jsonl"], ...own },
    { members: [`sessions/new/${session}.jsonl`, `sessions/new/${session}/subagents/agent-a1.jsonl`], ...own }, { members: ["sessions/rollout-restored.jsonl"], ...own },
  ]);
});

test("a Codex log whose records no view shows is no conversation, and such a record adds no duration", () => {
  const settings = (timestamp?: string) => codex("event_msg", { type: "thread_settings_applied" }, timestamp);
  const silent = (type: string, timestamp?: string) => codex("response_item", { type }, timestamp);
  const root = corpus("codex-activity", {
    "a.jsonl": [codexMeta("a"), settings(), codexMessage("developer", "Rules")],
    "b.jsonl": [codexMeta("b"), codexMessage("user", "Go", "2026-03-11T09:00:01Z"), settings("2026-03-11T10:00:00Z"), silent("reasoning", "2026-03-11T10:00:00Z")],
    "c.jsonl": [codexMeta("c"), codex("event_msg", { type: "turn_aborted", reason: "interrupted" }, "2026-03-11T09:00:02Z")],
    "d.jsonl": [codexMeta("d"), silent("reasoning"), silent("additional_tools"), silent("compaction")],
  });
  assert.deepStrictEqual(read(root).conversations.map(({ members, durationMs }) => ({ members, durationMs })), [
    { members: [join(root, "b.jsonl")], durationMs: 0 }, { members: [join(root, "c.jsonl")], durationMs: 0 },
  ]);
});

test("scripted runs are flagged from the Claude entrypoint and the Codex source", () => {
  const root = corpus("scripted", {
    "claude-print.jsonl": [claude("user", "2026-03-11T09:00:00Z", "Run", { sessionId: "p", entrypoint: "sdk-cli" })],
    "claude-print/subagents/agent-a1.jsonl": [claude("user", "2026-03-11T09:00:01Z", "Go", { sessionId: "p", entrypoint: "cli", isSidechain: true, agentId: "a1" })],
    "claude-typed.jsonl": [claude("user", "2026-03-11T09:01:00Z", "Run", { sessionId: "t" })],
    "codex-exec.jsonl": [codexMeta("e", { source: "exec" }), codexMessage("user", "Run", "2026-03-11T09:02:00Z")],
    "codex-typed.jsonl": [codexMeta("i"), codexMessage("user", "Run", "2026-03-11T09:03:00Z")],
  });
  const { conversations, totals } = read(root);
  assert.deepStrictEqual(conversations.map(({ scripted }) => scripted), [true, false, true, false]);
  assert.deepStrictEqual(totals, { conversations: 4, scripted: 2, uncountedTranscripts: 2 });
});

test("records outside the period add neither duration nor tokens", () => {
  const usage = { output_tokens: 7 };
  const root = corpus("bounds", {
    "s1.jsonl": [
      claude("assistant", "2026-03-09T19:59:59Z", [], { id: "before", usage }),
      claude("assistant", "2026-03-09T20:00:00Z", [], { id: "first", usage }),
      claude("assistant", "2026-03-12T19:59:59Z", [], { id: "last", usage }),
      claude("assistant", "2026-03-12T20:00:00Z", [], { id: "after", usage }),
    ],
  });
  const { since, until, conversations } = read(root);
  assert.deepStrictEqual([since, until], ["2026-03-09T20:00:00.000Z", "2026-03-12T20:00:00.000Z"]);
  assert.strictEqual(conversations[0].tokens, 14);
  assert.strictEqual(conversations[0].durationMs, 3 * DAY_MS - 1000);
});

test("one response's usage repeated across records counts once", () => {
  const usage = { input_tokens: 5, output_tokens: 50 };
  const root = corpus("repeats", {
    "s1.jsonl": [
      claude("assistant", "2026-03-11T09:00:00Z", [{ type: "text", text: "a" }], { id: "m1", usage }),
      claude("assistant", "2026-03-11T09:00:01Z", [{ type: "tool_use", id: "t", name: "Bash", input: {} }], { id: "m1", usage }),
      claude("assistant", "2026-03-11T09:00:02Z", [], { id: "m2", usage }),
    ],
  });
  assert.strictEqual(read(root).conversations[0].tokens, 110);
});

test("a Codex total comes only from in-period response usage", () => {
  const count = codex("event_msg", { type: "token_count", info: { total_token_usage: { total_tokens: 4000 }, last_token_usage: { total_tokens: 4000 } } });
  const root = corpus("codex-tokens", {
    "thread.jsonl": [
      codexMeta("t"), codexUsage("old", 900, "2026-03-01T09:00:00Z"), codexMessage("user", "Go"), count, count,
      codexUsage("r1", 40), codex("compacted", { message: "summary" }), codexUsage("compaction", 3), codexUsage("r2", 7),
    ],
  });
  assert.strictEqual(read(root).conversations[0].tokens, 50);
});

test("a Codex file without response usage is named and its conversation has no invented zero", () => {
  const root = corpus("codex-uncounted", {
    "alone.jsonl": [codexMeta("alone"), codexMessage("user", "Go")],
    "child.jsonl": [codexMeta("child", { parent_thread_id: "parent" }), codexMessage("user", "Go", "2026-03-11T09:02:00Z")],
    "parent.jsonl": [codexMeta("parent"), codexMessage("user", "Go", "2026-03-11T09:01:00Z"), codexUsage("r1", 11)],
  });
  assert.deepStrictEqual(read(root).conversations.map(({ tokens, uncountedPaths }) => ({ tokens, uncountedPaths })), [
    { tokens: null, uncountedPaths: [join(root, "alone.jsonl")] },
    { tokens: 11, uncountedPaths: [join(root, "child.jsonl")] },
  ]);
});

test("the period takes days, dates and zoned instants, and an omitted end is the helper's start", () => {
  const root = corpus("periods", {});
  mkdirSync(root, { recursive: true });
  const instants = read(root, ["--since", "2026-03-10T08:00:00+02:00", "--until", "2026-03-11T00:00:00.5Z"]);
  assert.deepStrictEqual([instants.since, instants.until], ["2026-03-10T06:00:00.000Z", "2026-03-11T00:00:00.500Z"]);
  const before = Date.now();
  const days = read(root, ["--since", "7d"]);
  const end = Date.parse(days.until ?? "");
  assert.ok(end >= before && end <= Date.now(), `the end is the helper's start (got ${days.until})`);
  assert.strictEqual(end - Date.parse(days.since ?? ""), 7 * DAY_MS);
  const clamped = read(root, ["--since", "2026-03-10", "--until", "2999-01-01"]);
  assert.ok(Date.parse(clamped.until ?? "") <= Date.now(), "a period never ends after the helper's start");
});

test("an invalid period exits 2 with every given directory unread, and an unknown option exits 2", () => {
  const root = corpus("invalid", { "s1.jsonl": [claude("user", "2026-03-11T09:00:00Z", "Go")] });
  const periods = [
    [], ["--since", "0d"], ["--since", "2026-02-30"], ["--since", "2026-03-10T08:00:00"], ["--since", "2999-01-01"],
    ["--since", "2026-03-10", "--until", "soon"], ["--since", "2026-03-12", "--until", "2026-03-10"],
  ];
  for (const args of periods) {
    const { status, stderr, index } = run([...args, root]);
    assert.strictEqual(status, 2, args.join(" "));
    assert.match(stderr, /\[session-view\] /);
    assert.deepStrictEqual([index.since, index.until, index.scanned, index.unreadableDirs, index.conversations], [null, null, 0, [root], []]);
  }
  assert.strictEqual(run([...PERIOD]).status, 2);
  assert.strictEqual(run([...PERIOD, "--top", "3", root]).status, 2);
});

test("unreadable, unrecognized and unidentified files are named, and a missing directory is not", { skip: process.getuid?.() === 0 }, () => {
  const root = corpus("coverage", {
    "locked/s1.jsonl": [claude("user", "2026-03-11T09:00:00Z", "Go")],
    "locked-file.jsonl": [claude("user", "2026-03-11T09:00:00Z", "Go")],
    "journal.jsonl": [{ type: "started", key: "x" }],
    "nameless.jsonl": [{ type: "user", timestamp: "2026-03-11T09:00:00Z", message: { content: "Go" } }],
  });
  chmodSync(join(root, "locked"), 0o000);
  chmodSync(join(root, "locked-file.jsonl"), 0o000);
  try {
    const { status, index } = run([...PERIOD, root, join(root, "absent")]);
    assert.strictEqual(status, 0);
    assert.deepStrictEqual(index.unreadableDirs, [join(root, "locked")]);
    assert.deepStrictEqual(index.unreadablePaths, [join(root, "locked-file.jsonl")]);
    assert.deepStrictEqual(index.unrecognizedPaths, [join(root, "journal.jsonl")]);
    assert.deepStrictEqual(index.unidentifiedPaths, [join(root, "nameless.jsonl")]);
    assert.deepStrictEqual(index.conversations.map(({ members }) => members), [[join(root, "nameless.jsonl")]]);
  } finally {
    chmodSync(join(root, "locked"), 0o755);
  }
});

test("unknown, malformed and undated records are counted while host telemetry is not", () => {
  const root = corpus("diagnostics", {
    "s1.jsonl": [
      claude("user", "2026-03-11T09:00:00Z", "Go"), { type: "cost-state", sessionId: "s1" }, { type: "brand-new" }, { type: "brand-new" },
      ...["data-flow-records", "relocated", "worktree-state", "continued-in"].map((type) => ({ type, sessionId: "s1" })),
      { type: "constructor" }, { type: "__proto__" }, "{not json", "null", { type: "user", timestamp: "2026-03-11T09:00:05Z", message: {} },
      { ...claude("assistant", "", [{ type: "text", text: "undated" }]), timestamp: undefined },
    ],
    "codex.jsonl": [codexMeta("p"), codex("event_msg", {}), { type: "response_item", payload: "bad" }],
  });
  const { unknownTypes, malformedRecords, undatedRecords, conversations } = read(root);
  assert.deepStrictEqual(Object.entries(unknownTypes), [["brand-new", 2], ["constructor", 1], ["__proto__", 1]]);
  assert.deepStrictEqual([malformedRecords, undatedRecords, conversations[0].durationMs], [5, 1, 0]);
});

test("a file last written before the period is not read", () => {
  const root = corpus("stale", { "s1.jsonl": [claude("user", "2026-03-11T09:00:00Z", "Go")] });
  age(root, "s1.jsonl");
  assert.deepStrictEqual([read(root).scanned, read(root).conversations], [0, []]);
});

test("the printed index puts its totals before its lists and each conversation on its own line", () => {
  const root = corpus("lines", {
    "a.jsonl": [claude("user", "2026-03-11T09:00:00Z", "Go", { sessionId: "a" })],
    "b.jsonl": [claude("user", "2026-03-11T09:00:01Z", "Go", { sessionId: "b" })],
  });
  const { stdout } = spawnSync(process.execPath, [SCRIPT, ...PERIOD, root], { encoding: "utf8" });
  const entries = stdout.split("\n").filter((line) => line.startsWith('{"id":"c'));
  assert.deepStrictEqual(entries.map((line) => JSON.parse(line.replace(/,$/, "")).id), ["c001", "c002"]);
  assert.match(stdout, /^"totals":\{"conversations":2,[^\n]*\n[\s\S]*^"batches":/m);
});

describe("an index larger than the pipe buffer", () => {
  let args: readonly string[];
  before(() => {
    const files = Array.from({ length: 300 }, (_, position) => [`${"p".repeat(120)}-${position}.jsonl`, [claude("user", "2026-03-11T09:00:00Z", "Go", { sessionId: `s${position}` })]]);
    args = [SCRIPT, ...PERIOD, corpus("volume", Object.fromEntries(files))];
  });

  test("arrives whole through a pipe", () => {
    const file = join(TEST_ROOT, "volume.json");
    const target = openSync(file, "w");
    try {
      assert.strictEqual(spawnSync(process.execPath, args, { stdio: ["ignore", target, "ignore"], timeout: TIMEOUT_MS }).status, 0);
    } finally {
      closeSync(target);
    }
    const written = readFileSync(file, "utf8");
    assert.ok(written.length > PIPE_BUFFER_BYTES, `the index must exceed the pipe buffer (got ${written.length})`);
    const piped = spawnSync(process.execPath, args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: MAX_BUFFER_BYTES, timeout: TIMEOUT_MS });
    assert.strictEqual(piped.status, 0);
    assert.strictEqual(piped.stdout, written);
  });

  test("keeps exit 0 when its reader closes early", async () => {
    const reader = spawn("head", ["-c", "64"], { stdio: ["pipe", "ignore", "ignore"] });
    const subject = spawn(process.execPath, args, { stdio: ["ignore", reader.stdin, "ignore"], timeout: TIMEOUT_MS });
    const exit = await once(subject, "exit");
    reader.stdin.destroy();
    assert.deepStrictEqual(exit, [0, null]);
  });
});

test("large messages do not stay in memory behind their cut entries", () => {
  const body = "x".repeat(256 * 1024);
  const files = Array.from({ length: 160 }, (_, position) => {
    const text = `<agent-message from="reviewer-with-a-long-name-${position}">${body}</agent-message>`;
    return [`s${position}.jsonl`, [claude("user", "2026-03-11T09:00:00Z", text, { sessionId: `s${position}`, isMeta: true })]];
  });
  const root = corpus("memory", Object.fromEntries(files));
  const { status, signal, stdout, stderr } = spawnSync("sh", [
    "-c", 'ulimit -c 0\nexec "$@"', "session-view-memory", process.execPath, "--max-old-space-size=32", SCRIPT, ...PERIOD, root,
  ], { cwd: root, encoding: "utf8", maxBuffer: MAX_BUFFER_BYTES, timeout: TIMEOUT_MS });
  assert.strictEqual(status, 0, `${signal}\n${stderr.slice(-2000)}`);
  assert.strictEqual(JSON.parse(stdout).conversations.length, files.length);
});

function views(root: string, args: readonly string[] = PERIOD) {
  const out = mkdtempSync(join(TEST_ROOT, "views-"));
  const index = read(root, [...args, "--out", out]);
  const texts = Object.fromEntries(readdirSync(out).sort().map((file) => [file, readFileSync(join(out, file), "utf8")]));
  return { index, out, texts };
}

test("a Claude view holds cut dialogue, tool names and failed results with their source lines", () => {
  const root = corpus("claude-view", {
    "app/s1.jsonl": [
      claude("user", "2026-03-11T09:00:00Z", `${"a".repeat(400)}b`),
      claude("user", "2026-03-11T09:00:01Z", `first\n\tsecond ${"é".repeat(387)}`),
      claude("assistant", "2026-03-11T09:00:02Z", [
        { type: "thinking", thinking: "hidden" }, { type: "text", text: "On it" },
        { type: "tool_use", id: "t1", name: "Bash", input: { command: "x".repeat(200) } }, { type: "tool_use", id: "t2", name: "Read", input: { file_path: "/a" } },
      ]),
      claude("user", "2026-03-11T09:03:02Z", [
        { type: "tool_result", tool_use_id: "t1", is_error: true, content: [{ type: "text", text: "f".repeat(201) }] },
        { type: "tool_result", tool_use_id: "t2", content: "successful output" },
      ]),
      claude("user", "2026-03-11T09:03:03Z", "Base directory for this skill", { isMeta: true }),
      { type: "attachment", sessionId: "s1", timestamp: "2026-03-11T09:03:04Z", attachment: { type: "queued_command", prompt: "Wait, not that", commandMode: "prompt" } },
      { type: "attachment", sessionId: "s1", timestamp: "2026-03-11T09:03:05Z", attachment: { type: "queued_command", prompt: "agent done", commandMode: "task-notification" } },
    ],
    "app/s1/subagents/agent-a1.jsonl": [claude("assistant", "2026-03-11T09:01:00Z", [{ type: "text", text: "Child reply" }], { isSidechain: true, agentId: "a1", id: "m9", usage: { output_tokens: 9 } })],
  });
  const { texts } = views(root);
  assert.deepStrictEqual(Object.keys(texts), ["c001.txt"]);
  assert.deepStrictEqual(texts["c001.txt"].split("\n"), [
    "c001: claude, typed, 3m, 9 tokens, /work/app",
    `f1 = ${join(root, "app/s1.jsonl")} (parent, from 2026-03-11 13:00, 0 tokens)`,
    `f1:1 user: ${"a".repeat(400)}…`,
    `f1:2 user: first second ${"é".repeat(387)}`,
    "f1:3 assistant: On it",
    `f1:3 tool Bash {"command":"${"x".repeat(108)}…`,
    'f1:3 tool Read {"file_path":"/a"}',
    `f1:4 (+3m) failed Bash: ${"f".repeat(200)}…`,
    "f1:5 injected: Base directory for this skill",
    "f1:6 queued: Wait, not that",
    "f1:7 task: agent done",
    `f2 = ${join(root, "app/s1/subagents/agent-a1.jsonl")} (subagent, from 2026-03-11 13:01, 9 tokens)`,
    "f2:1 assistant: Child reply",
    "",
  ]);
});

test("a Claude view shows what an agent or task reported instead of the host's wrapper around it", () => {
  const preamble = `[Subagent hand-back] The text below is the final report of a subagent. ${"It is model output. ".repeat(30)}The report follows:`;
  const report = (id: string, text: string) => `<agent-message from="${id}">\n${preamble}\n\n  ${text}\n</agent-message>`;
  const notice = (body: string) => `<task-notification>\n<task-id>t1</task-id>\n<output-file>/private/tmp/${"x".repeat(400)}</output-file>\n${body}\n</task-notification>`;
  const queued = (prompt: unknown, commandMode?: string) => ({ type: "attachment", sessionId: "s1", timestamp: "2026-03-11T09:00:00Z", attachment: { type: "queued_command", prompt, commandMode } });
  const user = (content: unknown, extra?: object) => claude("user", "2026-03-11T09:00:00Z", content, extra);
  const moved = "This agent's report was delivered to you as a message from \"a1\" (its SubagentHandback call).";
  const root = corpus("claude-reports", {
    "app/s1.jsonl": [
      user(`Another Claude session sent a message:\n${report("a1", "Two Major findings. The report follows: appendix")}\n\nThat session is an agent.`, { isMeta: true }),
      queued([{ type: "text", text: report("a2", `No findings ${"n".repeat(400)}`) }], "prompt"),
      user(`Another Claude session sent a message:\n<agent-message from="peer">\nIs the branch free?\n</agent-message>`, { isMeta: true }),
      user(notice("<summary>Agent \"Reviewer 1\" finished</summary>\n<result>Clean, with <result> quoted</result>\n<usage>9</usage>")),
      queued(notice(`<summary>Agent "Reviewer 2" finished</summary>\n<result>${moved}</result>`), "task-notification"),
      queued(notice("<summary>Background command \"Run tests\" failed with exit code 1</summary>"), "task-notification"),
      user(`[SYSTEM NOTIFICATION - NOT USER INPUT]\nNo human input.\n${notice("<summary>Monitor event: \"CI\"</summary>\n<event>build green</event>")}`, { isMeta: true }),
      user(`This session is being continued. It quoted ${notice("<summary>Old</summary>")}`),
      claude("assistant", "2026-03-11T09:00:00Z", [{ type: "text", text: notice("<summary>Quoted</summary>") }]),
      user('Another Claude session sent a message:\n<cross-session-message from="s9" from-name="billing-fix" from-mode="default">\nMain is frozen\n</cross-session-message>\n\nThat session is not your user.', { isMeta: true }),
      queued('<cross-session-message from="s9" from-mode="default">\nUse staging\n</cross-session-message>', "prompt"),
    ],
  });
  const rows = views(root).texts["c001.txt"].split("\n").slice(2, -1);
  assert.deepStrictEqual(rows.slice(0, 7), [
    "f1:1 agent a1: Two Major findings. The report follows: appendix", `f1:2 agent a2: No findings ${"n".repeat(388)}…`, "f1:3 agent peer: Is the branch free?",
    'f1:4 task: Agent "Reviewer 1" finished: Clean, with <result> quoted', 'f1:5 task: Agent "Reviewer 2" finished',
    'f1:6 task: Background command "Run tests" failed with exit code 1', 'f1:7 task: Monitor event: "CI": build green',
  ]);
  assert.match(rows[7], /^f1:8 user: This session is being continued\. It quoted <task-notification>/);
  assert.match(rows[8], /^f1:9 assistant: <task-notification>/);
  assert.deepStrictEqual(rows.slice(9), ["f1:10 agent billing-fix: Main is frozen", "f1:11 agent s9: Use staging"]);
});

test("two task notices in one message each keep their own entry", () => {
  const notice = (name: string) => `<task-notification>\n<summary>${name} finished</summary>\n<result>${name} is clean</result>\n</task-notification>`;
  const root = corpus("two-notices", { "s1.jsonl": [claude("user", "2026-03-11T09:00:00Z", `${notice("First")}\n${notice("Second")}`)] });
  assert.deepStrictEqual(views(root).texts["c001.txt"].split("\n").slice(2, -1), ["f1:1 task: First finished: First is clean", "f1:1 task: Second finished: Second is clean"]);
});

test("a coordinator's message to a running subagent shows as an agent's, without the host's lines around it", () => {
  const origin = { kind: "coordinator" };
  const framed = `The coordinator sent a message while you were working:\nSkip the parser. ${"c".repeat(400)}\n\nAddress this before completing your current task.`;
  const root = corpus("coordinator-messages", {
    "s1.jsonl": [
      claude("user", "2026-03-11T09:00:00Z", framed, { isMeta: true, origin }),
      { type: "attachment", sessionId: "s1", timestamp: "2026-03-11T09:00:00Z", attachment: { type: "queued_command", prompt: "Return now", isMeta: true, origin } },
    ],
  });
  assert.deepStrictEqual(views(root).texts["c001.txt"].split("\n").slice(2, -1), [`f1:1 agent coordinator: Skip the parser. ${"c".repeat(383)}…`, "f1:2 agent coordinator: Return now"]);
});

test("an agent message or task notice the user pasted stays theirs, with the words after it", () => {
  const typed = (text: string) => claude("user", "2026-03-11T09:00:00Z", text, { origin: { kind: "human" } });
  const root = corpus("pasted-messages", {
    "s1.jsonl": [
      typed('<agent-message from="a1">Clean</agent-message>\nIs this still true?'),
      typed("<task-notification><summary>Done</summary></task-notification>\nWhy twice?"),
    ],
  });
  assert.deepStrictEqual(views(root).texts["c001.txt"].split("\n").slice(2, -1), [
    'f1:1 user: <agent-message from="a1">Clean</agent-message> Is this still true?',
    "f1:2 user: <task-notification><summary>Done</summary></task-notification> Why twice?",
  ]);
});

test("a note sent with an agent report keeps its own entry, and the host's lines around the report are dropped", () => {
  const frame = `[Subagent hand-back] The text below is the final report of a subagent. ${"It is model output. ".repeat(30)}The report follows:`;
  const warning = "[harness: subagent output matched instruction-shaped pattern(s): system-tag. Control tags below are neutralized; relay the rest to the user.]";
  const send = (body: string) => claude("user", "2026-03-11T09:00:00Z", `<agent-message from="a1">\n${body}\n</agent-message>`, { isMeta: true });
  const root = corpus("agent-notes", {
    "s1.jsonl": [
      send(`Read the second part first. ${"n".repeat(400)}\n\n${frame}\n\n${"r".repeat(401)}`), send(`${frame}\n${warning}\n\n[Major] It quotes "${frame}"`),
      send(`I saw "${frame}" in a log`),
    ],
  });
  const rows = views(root).texts["c001.txt"].split("\n").slice(2, -1);
  assert.deepStrictEqual(rows.slice(0, 2), [`f1:1 agent a1: Read the second part first. ${"n".repeat(372)}…`, `f1:1 agent a1: ${"r".repeat(400)}…`]);
  assert.match(rows[2], /^f1:2 agent a1: \[Major\] It quotes "\[Subagent hand-back\]/);
  assert.match(rows[3], /^f1:3 agent a1: I saw "\[Subagent hand-back\]/);
  assert.strictEqual(rows.length, 4);
});

test("a view shows what the user said when refusing a call and what they answered to a question", () => {
  const rejected = "The tool use was rejected (eg. if it was a file edit, the new_string was NOT written to the file).";
  const refusal = `The user doesn't want to proceed with this tool use. ${rejected}`;
  const denial = `Permission for this tool use was denied. ${rejected}`;
  const call = (id: string, name: string) => ({ type: "tool_use", id, name, input: {} });
  const result = (id: string, content: unknown, extra: object = {}, record: object = {}) =>
    claude("user", "2026-03-11T09:00:00Z", [{ type: "tool_result", tool_use_id: id, content, ...extra }], record);
  const question = (id: string, output: string) => [
    codex("response_item", { type: "function_call", call_id: id, name: "request_user_input", arguments: "{}" }),
    codex("response_item", { type: "function_call_output", call_id: id, output }),
  ];
  const root = corpus("user-words", {
    "claude/s1.jsonl": [
      claude("assistant", "2026-03-11T09:00:00Z", [call("t1", "Bash"), call("t2", "Edit"), call("t3", "AskUserQuestion"), call("t4", "AskUserQuestion"), call("t5", "AskUserQuestion"), call("t6", "Write")]),
      result("t1", `${refusal} To tell you how to proceed, the user said:\nUse the other branch. ${"w".repeat(400)}`, { is_error: true }),
      result("t2", `${refusal} STOP what you are doing.`, { is_error: true }),
      result("t3", 'Your questions have been answered: "Which?"="Both".', {}, {
        toolUseResult: { answers: { "Which?": "Both", "When?": "Now" }, annotations: { "When?": { notes: "before lunch" } } },
      }),
      result("t4", 'Your questions have been answered: "Which?"="Neither".'),
      result("t5", "The dialog failed", { is_error: true }),
      result("t6", `${denial} The user said:\nKeep the old file`, { is_error: true }), result("t6", `${denial} The user declined it.`, { is_error: true }),
    ],
    "codex/a.jsonl": [
      codexMeta("p"), ...question("q1", JSON.stringify({ answers: { scope: { answers: ["Only the parser", "user_note: skip docs"] }, when: { answers: ["Today"] } } })),
      ...question("q2", "no answer arrived"),
    ],
  });
  const rows = Object.values(views(root).texts).flatMap((text) => text.split("\n").filter((row) => /^f1:\d+ (?:user|failed)/.test(row)));
  assert.deepStrictEqual(rows, [
    `f1:2 user (refused Bash): Use the other branch. ${"w".repeat(378)}…`, `f1:3 failed Edit: ${refusal} STOP what you are doing.`,
    "f1:4 user (answered AskUserQuestion): Both; Now (before lunch)", 'f1:5 user (answered AskUserQuestion): "Which?"="Neither".', "f1:6 failed AskUserQuestion: The dialog failed",
    "f1:7 user (refused Write): Keep the old file", `f1:8 failed Write: ${denial} The user declined it.`,
    "f1:3 user (answered request_user_input): Only the parser; user_note: skip docs; Today",
  ]);
});

test("an answer Codex sends back as a message shows as the user's answer, and an unreadable one shows whole", () => {
  const reply = (body: string) => `<send_user_message_question_reply>\n${body}\n</send_user_message_question_reply>`;
  const answer = (question: string, text: string) => ({ answer: text, question, questionItemId: "i1" });
  const rows = codexRows("codex-replies", [
    codexMessage("user", reply(JSON.stringify([answer("Which?", "Both"), answer("When?", "Today")]))), codexMessage("user", reply("[not json")),
    codexMessage("user", `Why does ${reply("[]")} appear?`),
  ]);
  assert.deepStrictEqual(rows, [
    "f1:3 user (answered request_user_input_async): Both; Today", `f1:4 user: ${reply("[not json").replaceAll("\n", " ")}`,
    `f1:5 user: Why does ${reply("[]").replaceAll("\n", " ")} appear?`,
  ]);
});

test("a message logged late adds no gap to the entry after it", () => {
  const root = corpus("late-entry", {
    "s1.jsonl": [
      claude("user", "2026-03-11T09:00:00Z", "Go"), claude("assistant", "2026-03-11T09:10:00Z", [{ type: "text", text: "Working" }]),
      { type: "attachment", sessionId: "s1", timestamp: "2026-03-11T09:01:00Z", attachment: { type: "queued_command", prompt: "Stop", commandMode: "prompt" } },
      claude("assistant", "2026-03-11T09:10:30Z", [{ type: "text", text: "Stopped" }]), claude("user", "2026-03-11T09:12:00Z", "Thanks"),
    ],
  });
  assert.deepStrictEqual(views(root).texts["c001.txt"].split("\n").slice(2, -1), [
    "f1:1 user: Go", "f1:2 (+10m) assistant: Working", "f1:3 queued: Stop", "f1:4 assistant: Stopped", "f1:5 (+2m) user: Thanks",
  ]);
});

test("text a host adds in the user's name is injected, while a user who quotes its tags keeps their label", () => {
  const user = (content: string, extra?: object) => claude("user", "2026-03-11T09:00:00Z", content, extra);
  const queued = (extra: object) => ({ type: "attachment", sessionId: "s1", timestamp: "2026-03-11T09:00:00Z", attachment: { type: "queued_command", prompt: "Look here", ...extra } });
  const reminder = "<system-reminder>\nThe date changed\n</system-reminder>";
  const message = (...texts: string[]) => codex("response_item", { type: "message", role: "user", content: texts.map((text) => ({ type: "input_text", text })) });
  const root = corpus("injected", {
    "claude/s1.jsonl": [
      user("This session is being continued", { isCompactSummary: true }), user("<local-command-stdout>Set model</local-command-stdout>"),
      user("<bash-stdout>out</bash-stdout><bash-stderr></bash-stderr>"), user("<bash-input>ls</bash-input>"), user("<command-name>/model</command-name>"),
      user("<local-command-stdout> is the tag I mean"), queued({ isMeta: true }), queued({ commandMode: "prompt" }),
      user(reminder), user('<system-reminder id="a1">Note</system-reminder>'), user(`${reminder}\n${reminder}\n`), user(`${reminder} Stop there ${reminder}`),
      user("<ide_opened_file>The user opened /a.ts</ide_opened_file>"), user('<terminal name="zsh">ok</terminal>'), user('<terminal name="zsh"> is still open'),
    ],
    "codex/a.jsonl": [
      codexMeta("p"), message(`# AGENTS.md instructions for /a\n<INSTRUCTIONS>${"r".repeat(400)}</INSTRUCTIONS>`, "<environment_context>zsh</environment_context>", "Fix it"),
      message("<skill>\n<name>commit</name>\n</skill>"), message("<skill> loads twice"), message("<user_shell_command>ls</user_shell_command>"),
    ],
  });
  const lines = Object.values(views(root).texts).map((text) => text.split("\n").slice(2, -1));
  const rows = lines.map((entries) => entries.map((row) => row.replace(/^f1:(\d+) ([a-z]+): .*$/, "$1 $2")));
  assert.deepStrictEqual(rows, [
    ["1 injected", "2 injected", "3 injected", "4 user", "5 user", "6 user", "7 injected", "8 queued", "9 injected", "10 injected", "11 injected", "12 injected", "12 user", "13 injected", "14 injected", "15 user"],
    ["2 injected", "2 injected", "2 user", "3 injected", "4 user", "5 user"],
  ]);
  assert.strictEqual(lines[1][0], `f1:2 injected: # AGENTS.md instructions for /a <INSTRUCTIONS>${"r".repeat(74)}…`);
});

test("the user's words after a long host text keep their own entry", () => {
  const user = (content: string) => claude("user", "2026-03-11T09:00:00Z", content);
  const root = corpus("claude-context", {
    "s1.jsonl": [
      user(`<fork-boilerplate>\n${"b".repeat(900)}\n</fork-boilerplate>\n\nYour directive: Read the tests`), user(`<system-reminder>\n${"r".repeat(900)}\n</system-reminder>\nFix it`),
    ],
  });
  assert.deepStrictEqual(views(root).texts["c001.txt"].split("\n").slice(2, -1), [
    `f1:1 injected: <fork-boilerplate> ${"b".repeat(101)}…`, "f1:1 user: Read the tests", `f1:2 injected: <system-reminder> ${"r".repeat(102)}…`, "f1:2 user: Fix it",
  ]);
});

test("context Codex puts before a message is injected, and the request after it stays the user's", () => {
  const tabs = "- component.tsx: src/component.tsx\n".repeat(30);
  const ide = `# Context from my IDE setup:\n\n## Active selection of the file:\n## My request for Codex:\nquoted\n## Open tabs:\n${tabs}\n## My request for Codex:\n`;
  const root = corpus("codex-context", {
    "a.jsonl": [
      codexMeta("p"), codexMessage("user", `${ide}Revert the parser`), codexMessage("user", "## Referenced chats with Codex:\n- Old chat\n## My request for Codex:\nGo on"),
      codexMessage("user", "Why does it say ## My request for Codex: there?"),
      codexMessage("user", "# Files mentioned by the user:\n\n## a.png: /tmp/a.png\n\n## My request:\nWhy does ## My request: show?"),
      codexMessage("user", "Fill this form:\n## My request:\nA new parser"),
    ],
  });
  const rows = views(root).texts["c001.txt"].split("\n").slice(2, -1);
  assert.match(rows[0], /^f1:2 injected: # Context from my IDE setup: [^…]+…$/);
  assert.deepStrictEqual(rows.slice(1), [
    "f1:2 user: Revert the parser", "f1:3 injected: ## Referenced chats with Codex: - Old chat", "f1:3 user: Go on",
    "f1:4 user: Why does it say ## My request for Codex: there?", "f1:5 injected: # Files mentioned by the user: ## a.png: /tmp/a.png",
    "f1:5 user: Why does ## My request: show?", "f1:6 user: Fill this form: ## My request: A new parser",
  ]);
});

test("a Claude view shows compactions, failed hooks and turns a hook stopped, and no hook that passed", () => {
  const record = (type: string, extra: object) => ({ type, sessionId: "s1", timestamp: "2026-03-11T09:00:00Z", ...extra });
  const hook = (type: string, extra: object = {}) => record("attachment", { attachment: { type, hookName: "PostToolUse:Bash", hookEvent: "PostToolUse", ...extra } });
  const stop = (extra: object) => record("system", { subtype: "stop_hook_summary", hookErrors: [], preventedContinuation: false, stopReason: "", ...extra });
  const root = corpus("claude-events", {
    "s1.jsonl": [
      claude("user", "2026-03-11T09:00:00Z", "Go"), record("system", { subtype: "compact_boundary", content: "Conversation compacted" }),
      hook("hook_non_blocking_error", { stderr: "Cannot find module", stdout: "", exitCode: 1 }), hook("hook_error_during_execution", { content: "timed out" }),
      hook("hook_success", { stdout: "fine", exitCode: 0 }), stop({}), stop({ hookErrors: ["no such file", "denied"] }),
      stop({ preventedContinuation: true, stopReason: "Budget spent" }), record("system", { subtype: "turn_duration", durationMs: 5 }),
    ],
  });
  assert.deepStrictEqual(views(root).texts["c001.txt"].split("\n").slice(3, -1), [
    "f1:2 event: compacted", "f1:3 event: hook PostToolUse:Bash failed exit 1 Cannot find module", "f1:4 event: hook PostToolUse:Bash failed timed out",
    "f1:7 event: hook error no such file; denied", "f1:8 event: turn stopped by a hook Budget spent",
  ]);
});

test("a tool input too long for its limit keeps the end of each long path", () => {
  const long = "/Users/someone/Documents/Repositories/a-project.worktrees/a-long-branch-name-for-this-change/references/workflow";
  const spaced = "/Users/someone/Library/Mobile Documents/A Vault/Personal Notes/Tasks/a-project/a-long-task-folder-name/plan.md";
  const inputs = [
    { file_path: `${long}/rules.md`, offset: 3 }, { path: spaced }, { command: `cd ${long} && git log -1 ~/a/b/c/d https://example.test/a/b/c/d "$HOME/a/b/c/d/e"` },
    { command: "cat /a/b/c/d/e/f.md" },
  ];
  const root = corpus("long-paths", {
    "claude/s1.jsonl": [claude("assistant", "2026-03-11T09:00:00Z", inputs.map((input, at) => ({ type: "tool_use", id: `t${at}`, name: "Tool", input })))],
    "codex/a.jsonl": [codexMeta("p"), codex("response_item", { type: "function_call", call_id: "k", name: "shell", arguments: JSON.stringify({ cmd: `sed -n 1,20p ${long}/rules.md` }) })],
  });
  const { texts } = views(root);
  const rows = Object.values(texts).flatMap((text) => text.split("\n").filter((row) => row.includes(" tool ")));
  assert.deepStrictEqual(rows.sort(), [
    'f1:1 tool Tool {"command":"cat /a/b/c/d/e/f.md"}',
    'f1:1 tool Tool {"command":"cd …/references/workflow && git log -1 ~/a/b/c/d https://example.test/a/b/c/d \\"$HOME/a/b/c/d/e\\""}',
    'f1:1 tool Tool {"file_path":"…/workflow/rules.md","offset":3}', 'f1:1 tool Tool {"path":"…/a-long-task-folder-name/plan.md"}',
    'f1:2 tool shell {"cmd":"sed -n 1,20p …/workflow/rules.md"}',
  ]);
});

test("a prompt for Codex's approval reviewer is one injected entry", () => {
  const prompt = ["Assess this command", "ls -la"].map((text) => ({ type: "input_text", text }));
  const root = corpus("codex-reviewer", {
    "a-parent.jsonl": [codexMeta("p"), codexMessage("user", "Go")],
    "b-reviewer.jsonl": [
      codexMeta("g", { parent_thread_id: "p", source: { subagent: { other: "guardian" } } }, "2026-03-11T09:01:00Z"),
      codex("response_item", { type: "message", role: "user", content: prompt }, "2026-03-11T09:01:01Z"), codexMessage("assistant", "Allowed", "2026-03-11T09:01:02Z"),
    ],
  });
  const rows = views(root).texts["c001.txt"].split("\n").filter((row) => /^f\d:/.test(row));
  assert.deepStrictEqual(rows, ["f1:2 user: Go", "f2:2 injected: Assess this command ls -la", "f2:3 assistant: Allowed"]);
});

test("a Codex view shows calls, failures and stops, and a child's starts after its copied history", () => {
  const output = (call: string, value: unknown) => codex("response_item", { type: "custom_tool_call_output", call_id: call, output: value });
  const call = (id: string, name: string, input: string) => codex("response_item", { type: "custom_tool_call", call_id: id, name, input });
  const child = { parent_thread_id: "p", source: { subagent: { thread_spawn: { parent_thread_id: "p" } } } };
  const encrypted = `gAAAA${"x".repeat(95)}`;
  const root = corpus("codex-view", {
    "a-parent.jsonl": [
      codexMeta("p"), codexMessage("developer", "Injected rules"), codexMessage("user", "Fix it"), codexMessage("assistant", "Looking"),
      call("k1", "exec", "ls"), output("k1", [{ type: "input_text", text: "Script completed\nWall time: 1\nOutput:\n" }, { type: "input_text", text: "Exit code: 1 was quoted" }]),
      call("k2", "exec", "bad"), output("k2", "Script failed\nboom"),
      codex("response_item", { type: "function_call", call_id: "k3", name: "shell", arguments: '{"cmd":"false"}' }),
      codex("response_item", { type: "function_call_output", call_id: "k3", output: "Chunk ID: 1\nWall time: 2\nProcess exited with code 2\nOutput:\nno such file" }),
      codex("response_item", { type: "function_call_output", call_id: "k3", output: JSON.stringify({ output: "denied", exit_code: 7 }) }),
      codex("response_item", { type: "function_call_output", call_id: "k3", output: JSON.stringify({ output: "Script failed is quoted", exit_code: 0 }) }),
      codex("event_msg", { type: "item_completed", item: { type: "CommandExecution", status: "failed", exit_code: 3, aggregated_output: "inner failure" } }),
      codex("event_msg", { type: "item_completed", item: { type: "CommandExecution", status: "completed", exit_code: 0, aggregated_output: "fine" } }),
      codex("event_msg", { type: "turn_aborted", reason: "interrupted" }), codex("event_msg", { type: "turn_aborted", reason: "replaced" }),
      codex("event_msg", { type: "task_complete", error: { message: "lost connection" } }), codex("compacted", { message: "summary" }),
      codex("response_item", { type: "agent_message", author: "/root", recipient: "/root/r1", content: [{ type: "input_text", text: "Review this" }] }),
      codexUsage("r1", 5),
      codex("response_item", { type: "agent_message", author: "/root", recipient: "/root/r1", content: [{ type: "input_text", text: "Payload:" }, { type: "encrypted_content", encrypted_content: encrypted }] }),
      codex("response_item", { type: "function_call", call_id: "k4", name: "spawn_agent", arguments: JSON.stringify({ task_name: "r1", message: encrypted }) }),
    ],
    "b-child.jsonl": [
      codexMeta("c", child, "2026-03-11T09:00:01Z"), codexMessage("user", "Copied request", "2026-03-11T09:00:01Z"),
      codexMessage("developer", "You are now a newly spawned child agent. Done.", "2026-03-11T09:00:01Z"),
      codexMessage("assistant", "Child work", "2026-03-11T09:00:02Z"),
    ],
  });
  const rows = views(root).texts["c001.txt"].split("\n");
  assert.deepStrictEqual(rows.slice(2), [
    "f1:3 user: Fix it", "f1:4 assistant: Looking", "f1:5 tool exec ls", "f1:7 tool exec bad", "f1:8 failed exec: Script failed boom",
    'f1:9 tool shell {"cmd":"false"}', "f1:10 failed shell: exit 2 no such file", "f1:11 failed shell: exit 7 denied",
    "f1:13 failed CommandExecution: exit 3 inner failure", "f1:15 event: turn aborted interrupted", "f1:17 event: turn failed lost connection",
    "f1:18 event: compacted", "f1:19 agent /root to /root/r1: Review this",
    "f1:21 agent /root to /root/r1: Payload: (encrypted)", 'f1:22 tool spawn_agent {"task_name":"r1","message":"(encrypted)"}',
    `f2 = ${join(root, "b-child.jsonl")} (subagent, from 2026-03-11 13:00, unknown tokens)`, "f2:4 assistant: Child work", "",
  ]);
});

function codexCall(id: string, name: string): object {
  return codex("response_item", { type: "function_call", call_id: id, name, arguments: "{}" });
}

function codexOutput(id: string, output: unknown): object {
  return codex("response_item", { type: "function_call_output", call_id: id, output });
}

function codexItem(item: object): object {
  return codex("event_msg", { type: "item_completed", item });
}

function codexRows(name: string, records: readonly object[]): string[] {
  const { texts } = views(corpus(name, { "a.jsonl": [codexMeta("p"), codexMessage("user", "Go"), ...records] }));
  return texts["c001.txt"].split("\n").slice(3, -1).filter((row) => !/^f1:\d+ tool /.test(row));
}

test("only a Codex turn that ended on an error shows its end, and a stopped turn keeps its error", () => {
  const rows = codexRows("codex-turn-ends", [
    codex("event_msg", { type: "task_complete", last_agent_message: "Done" }), codex("event_msg", { type: "task_complete", error: null }),
    codex("event_msg", { type: "task_complete", error: { message: `usage limit ${"x".repeat(500)}` } }),
    codex("event_msg", { type: "turn_aborted", reason: "budget_limited", error: { message: "no budget left" } }),
  ]);
  assert.strictEqual(rows.length, 2);
  assert.match(rows[0], /^f1:5 event: turn failed usage limit x{388}…$/);
  assert.strictEqual(rows[1], "f1:6 event: turn aborted budget_limited no budget left");
});

test("a declined Codex command or patch shows once, with what was declined", () => {
  const rows = codexRows("codex-declined", [
    codexCall("d1", "exec_command"), codexItem({ type: "CommandExecution", id: "d1", status: "declined", command: ["/bin/zsh", "-lc", "rm x"] }), codexOutput("d1", "exec command rejected by user"),
    codexItem({ type: "CommandExecution", id: "nested", status: "declined", command: ["git", "push"] }),
    codexCall("p1", "apply_patch"), codexItem({ type: "FileChange", id: "p1", status: "declined", changes: { "/a/b.ts": {}, "/a/c.ts": {} } }), codexOutput("p1", "patch rejected by user"),
    codexCall("d2", "exec_command"), codexOutput("d2", "exec command rejected by user"), codexCall("p2", "apply_patch"), codexOutput("p2", "patch rejected by user"),
  ]);
  assert.deepStrictEqual(rows, [
    "f1:4 declined exec_command: /bin/zsh -lc rm x", "f1:6 declined CommandExecution: git push", "f1:8 declined apply_patch: /a/b.ts /a/c.ts",
    "f1:11 failed exec_command: exec command rejected by user", "f1:13 failed apply_patch: patch rejected by user",
  ]);
});

test("a failed Codex call shows once, under its tool's name and with the reason its record holds", () => {
  const rows = codexRows("codex-failed-once", [
    codexCall("k1", "exec_command"), codexItem({ type: "CommandExecution", id: "k1", status: "failed", exit_code: 2, aggregated_output: "no such file" }),
    codexOutput("k1", "Process exited with code 2\nOutput:\nno such file"), codexCall("k2", "exec_command"), codexOutput("k2", "Process exited with code 3\nOutput:\nlater"),
    codexItem({ type: "FileChange", id: "f1", status: "failed", stderr: "hunk did not apply" }), codexItem({ type: "McpToolCall", id: "m1", status: "failed", error: "server closed" }),
    codexItem({ type: "McpToolCall", id: "m2", status: "failed", error: { message: "timed out" } }),
    codexItem({ type: "McpToolCall", id: "m3", status: "failed", result: { content: [{ type: "text", text: "not found" }] } }),
    codexItem({ type: "DynamicToolCall", id: "t1", status: "failed", content_items: [{ type: "inputText", text: "bad input" }] }),
  ]);
  assert.deepStrictEqual(rows, [
    "f1:4 failed exec_command: exit 2 no such file", "f1:7 failed exec_command: exit 3 later", "f1:8 failed FileChange: hunk did not apply",
    "f1:9 failed McpToolCall: server closed", "f1:10 failed McpToolCall: timed out", "f1:11 failed McpToolCall: not found", "f1:12 failed DynamicToolCall: bad input",
  ]);
});

test("a Codex result shows its exit code from every envelope, and a zero exit code hides a quoted failure", () => {
  const envelopes: [unknown, string | null][] = [
    [{ exit_code: 1, output: "from an object" }, "exit 1 from an object"], [JSON.stringify({ exitCode: 4, output: "camel case" }), "exit 4 camel case"],
    ["Exit code: 5\nOutput:\nshort header", "exit 5 short header"],
    [[{ type: "input_text", text: "Process exited with code 6\nOutput:\n" }, { type: "input_text", text: "second block" }], "exit 6 second block"],
    [[{ type: "input_text", text: "Wall time: 1 seconds\nOutput:" }, { type: "input_text", text: "This action was rejected" }], "This action was rejected"],
    [[{ type: "input_text", text: "Wall time: 1 seconds\nOutput:" }, { type: "input_text", text: JSON.stringify({ output: "wrapped", exit_code: 8 }) }], "exit 8 wrapped"],
    ["Process exited with code 0\nOutput:\nScript failed\nProcess exited with code 9", null],
  ];
  const rows = codexRows("codex-envelopes", [codexCall("k", "shell"), ...envelopes.map(([output]) => codexOutput("k", output))]);
  assert.deepStrictEqual(rows, envelopes.flatMap(([, shown], position) => shown === null ? [] : [`f1:${position + 4} failed shell: ${shown}`]));
});

test("only Codex's own sentences mark a plain result as failed", () => {
  const failures = [
    "exec_command failed for `ls`: gone", "apply_patch verification failed: no match", "write_stdin failed: closed", "write_stdin approval failed: no",
    "collab spawn failed: limit", "collab tool failed: gone", "Script failed\nboom", "This action was rejected due to risk",
  ];
  const outputs = ["No tests failed", "Two old checks failed before the fix", ...failures, "The log says exec_command failed", "InputValidationError: x"];
  const rows = codexRows("codex-sentences", [codexCall("k", "shell"), ...outputs.map((output) => codexOutput("k", output))]);
  assert.deepStrictEqual(rows, failures.map((output, position) => `f1:${position + 6} failed shell: ${output.replace("\n", " ")}`));
});

test("a Codex message sent while the turn goes on shows as the assistant's", () => {
  const content = [{ type: "Text", text: "Which scope?" }];
  const rows = codexRows("codex-async", [
    codexItem({ type: "AgentMessage", id: "a1", content, delivery: "async" }), codexItem({ type: "AgentMessage", id: "a2", content }),
    codex("event_msg", { type: "agent_message", message: "Still working", delivery: "async" }), codex("event_msg", { type: "agent_message", message: "Copied reply" }),
  ]);
  assert.deepStrictEqual(rows, ["f1:3 assistant: Which scope?", "f1:5 assistant: Still working"]);
});

test("an oversize view splits into parts that each fit a batch and name their files", () => {
  const text = "w".repeat(500);
  const long = Array.from({ length: 1900 }, (_, position) => claude("user", "2026-03-11T09:00:00Z", `${position} ${text}`));
  const root = corpus("oversize", {
    "app/s1.jsonl": long,
    "app/s1/subagents/agent-a1.jsonl": [claude("user", "2026-03-11T09:00:01Z", "Child", { isSidechain: true, agentId: "a1" })],
    "app/s2.jsonl": [claude("user", "2026-03-11T09:00:02Z", "Small", { sessionId: "s2" })],
  });
  const { index, texts, out } = views(root);
  const parts = index.conversations[0].views;
  assert.deepStrictEqual(parts.map(({ file }) => file), ["c001-1.txt", "c001-2.txt"]);
  const rows = parts.flatMap(({ file, bytes }, position) => {
    assert.ok(bytes <= BATCH_BYTES, `${file} holds ${bytes} bytes`);
    assert.strictEqual(statSync(join(out, file)).size, bytes);
    const [heading, legend, ...lines] = texts[file].trimEnd().split("\n");
    assert.match(heading, new RegExp(`^c001 part ${position + 1} of 2: `));
    assert.ok(legend.startsWith(`f1 = ${join(root, "app/s1.jsonl")} `));
    return lines.filter((line) => line.startsWith("f1:"));
  });
  assert.deepStrictEqual(rows.map((row) => Number(/^f1:(\d+) /.exec(row)?.[1])), long.map((_, position) => position + 1));
  assert.match(texts["c001-2.txt"], /\nf2:1 user: Child\n$/);
  assert.deepStrictEqual(index.batches.map((batch) => batch.views), [["c001-1.txt"], ["c001-2.txt", "c002.txt"]]);
  for (const { bytes } of index.batches) assert.ok(bytes <= BATCH_BYTES);
});

test("a name of any length or shape stays short on its row, and the view fits a batch", () => {
  const long = "n".repeat(BATCH_BYTES);
  const short = `${"n".repeat(120)}…`;
  const root = corpus("long-names", {
    "claude/s1.jsonl": [
      claude("user", "2026-03-11T09:00:00Z", `<agent-message from="${long}">Hi</agent-message>`, { cwd: `/${long}` }), claude("user", "2026-03-11T09:00:00Z", '<agent-message from="a\nb">Hi</agent-message>'),
      claude("assistant", "2026-03-11T09:00:00Z", [{ type: "tool_use", id: "t1", name: long, input: {} }]),
      claude("user", "2026-03-11T09:00:00Z", [{ type: "tool_result", tool_use_id: "t1", is_error: true, content: "gone" }]),
      { type: "attachment", sessionId: "s1", timestamp: "2026-03-11T09:00:00Z", attachment: { type: "hook_error_during_execution", hookName: long, content: "timed out" } },
    ],
    "codex/a.jsonl": [
      codexMeta("p", {}, "2026-03-11T09:00:01Z"), codex("response_item", { type: "agent_message", author: long, recipient: long, content: [{ type: "input_text", text: "Hi" }] }, "2026-03-11T09:00:01Z"),
      codexCall("k", long), codexOutput("k", "Script failed"), codexItem({ type: long, id: "i", status: "failed", stderr: "gone" }),
    ],
  });
  const { index, texts } = views(root);
  assert.ok(texts["c001.txt"].startsWith(`c001: claude, typed, 0m, 0 tokens, /${"n".repeat(399)}…\n`));
  assert.deepStrictEqual(Object.values(texts).flatMap((text) => text.split("\n").slice(2, -1)), [
    `f1:1 agent ${short}: Hi`, "f1:2 agent a b: Hi", `f1:3 tool ${short} {}`, `f1:4 failed ${short}: gone`, `f1:5 event: hook ${short} failed timed out`,
    `f1:2 agent ${short} to ${short}: Hi`, `f1:3 tool ${short} {}`, `f1:4 failed ${short}: Script failed`, `f1:5 failed ${short}: gone`,
  ]);
  for (const { bytes } of index.batches) assert.ok(bytes <= BATCH_BYTES);
});

test("an output directory that cannot be checked exits 2 with its reason and still prints the index", { skip: process.getuid?.() === 0 }, () => {
  const root = corpus("locked-out", { "s1.jsonl": [claude("user", "2026-03-11T09:00:00Z", "Go")], "locked/keep.txt": ["x"] });
  chmodSync(join(root, "locked"), 0o000);
  try {
    const { status, stderr, index } = run([...PERIOD, "--out", join(root, "locked", "views"), root]);
    assert.deepStrictEqual([status, index.since, index.unreadableDirs], [2, null, [root]]);
    assert.match(stderr, /^\[session-view\] --out [^\n]*EACCES\n$/);
  } finally {
    chmodSync(join(root, "locked"), 0o755);
  }
});

test("views are private, sized the same without --out, and never overwrite a file", () => {
  const root = corpus("private", { "s1.jsonl": [claude("user", "2026-03-11T09:00:00Z", "Go")] });
  const { index, out } = views(root);
  assert.strictEqual(statSync(join(out, "c001.txt")).mode & 0o777, 0o600);
  assert.deepStrictEqual(read(root).conversations, index.conversations);
  writeFileSync(join(out, "c001.txt"), "kept");
  const again = run([...PERIOD, "--out", out, root]);
  assert.strictEqual(again.status, 2);
  assert.strictEqual(readFileSync(join(out, "c001.txt"), "utf8"), "kept");
  const absent = run([...PERIOD, "--out", join(out, "absent"), root]);
  assert.deepStrictEqual([absent.status, absent.index.since, absent.index.unreadableDirs], [2, null, [root]]);
});
