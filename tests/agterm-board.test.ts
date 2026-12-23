import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createContext, runInContext } from "node:vm";

const page = readFileSync(new URL("../references/hooks/agterm-board.html", import.meta.url), "utf8");
const [, script] = /<script>([\s\S]*)<\/script>/.exec(page) ?? [];
const NOW = 1_798_023_600;

type Session = Record<string, unknown>;

const session = (id: string, more: Session = {}): Session => ({
  id, name: id, title: `✳ ${id}`, foreground: ["claude"], split: false, activePanes: [], statusChangedAt: NOW - 60.25, ...more,
});
const active = { status: "active", statusPane: "left", activePanes: ["left"] };
const tree = (...sessions: Session[]) => ({ workspaces: [{ name: "Work", sessions }] });

class FakeElement {
  className = "";
  textContent = "";
  parent: FakeElement | undefined;
  readonly children: FakeElement[] = [];
  readonly listeners: (() => void)[] = [];
  append(...added: FakeElement[]) {
    for (const element of added) this.insertBefore(element, null);
  }
  insertBefore(element: FakeElement, next: FakeElement | null) {
    element.remove();
    this.children.splice(next === null ? this.children.length : this.children.indexOf(next), 0, element);
    element.parent = this;
  }
  remove() {
    this.parent?.children.splice(this.parent.children.indexOf(this), 1);
    this.parent = undefined;
  }
  addEventListener(_event: string, listener: () => void) {
    this.listeners.push(listener);
  }
}

function openPage(answer?: (method: string) => unknown) {
  const elements = { notice: new FakeElement(), agents: new FakeElement() };
  const requests: unknown[][] = [];
  const updates: (() => Promise<void>)[] = [];
  const context = createContext({
    document: { getElementById: (id: keyof typeof elements) => elements[id], createElement: () => new FakeElement() },
    setTimeout: (update: () => Promise<void>) => updates.push(update),
    ...(answer && { agterm: { request: async (...request: [string]) => {
      requests.push(request);
      return answer(request[0]);
    } } }),
  });
  runInContext(script, context);
  return {
    ...elements,
    requests,
    async updated() {
      while (updates.length === 0) await new Promise(setImmediate);
      return updates.shift()!;
    },
    rows: () => elements.agents.children.map(({ className, children: [button] }) => {
      const [, name, age, line] = button.children.map(({ textContent }) => textContent);
      return { group: className, name, age, line };
    }),
    agentRows: runInContext("agentRows", context),
    ageText: runInContext("ageText", context),
  };
}

function rowsOf(sessions: readonly Session[], starts = new Map(), now = NOW) {
  return openPage().agentRows(tree(...sessions), starts, now).map(({ name, line, group, seconds }: Session) => ({ name, line, group, seconds }));
}

const namesOf = (...sessions: Session[]) => rowsOf(sessions).map(({ group, name }: Session) => `${group} ${name}`);

test("agents that wait come first, then working ones, then idle ones, each group in sidebar order", () => {
  assert.deepEqual(namesOf(
    session("idle-1"),
    session("working-1", active),
    session("asks", { status: "completed", info: "waiting for you: Which format?" }),
    session("working-2", active),
    session("blocked", { status: "blocked", statusPane: "left" }),
    session("finished", { status: "completed" }),
  ), ["waiting asks", "waiting blocked", "working working-1", "working working-2", "idle idle-1", "idle finished"]);
});

test("only sessions with an open agent are listed, companions included", () => {
  assert.deepEqual(namesOf(
    session("shell", { foreground: undefined }),
    session("editor", { foreground: ["vim", "claude"] }),
    session("codex", { foreground: ["/opt/homebrew/bin/codex", "resume"] }),
    session("script", { foreground: ["node", "/opt/lib/codex.js"] }),
    session("companion", { parent: "codex" }),
  ), ["idle codex", "idle script", "idle companion"]);
});

test("a row shows the session's line, and an agent without one is still listed", () => {
  assert.deepEqual(rowsOf([session("task", { ...active, info: "step 5/8 · 2 reviewers" }), session("plain", active)]), [
    { name: "task", line: "step 5/8 · 2 reviewers", group: "working", seconds: 60.25 },
    { name: "plain", line: "", group: "working", seconds: 60.25 },
  ]);
  assert.deepEqual(rowsOf([session("titled", { name: "" }), session("bare", { name: "", title: undefined })]).map(({ name }: Session) => name), ["✳ titled", "Unnamed session"]);
});

test("an agent whose line expires is working, also while agterm shows no status", () => {
  const running = { info: "step 5/8", infoHideAfter: 14_400 };
  assert.deepEqual(namesOf(
    session("stopped", { info: "stopped at step 5/8", infoHideAfter: 0 }),
    session("approved", running),
    session("blocked", { ...running, status: "blocked", statusPane: "left" }),
    session("pair", { ...running, split: true, splitForeground: ["codex"] }),
  ), ["waiting blocked", "working approved", "working pair · left pane", "idle stopped", "idle pair · right pane"]);
});

test("a split lists both agents and gives the line to the one it describes", () => {
  const split = (more: Session) => rowsOf([session("pair", { split: true, splitForeground: ["codex"], ...more })]).map(({ name, line, group }: Session) => [name, group, line]);
  assert.deepEqual(split({ ...active, activePanes: ["left", "right"], info: "step 1/2" }), [
    ["pair · left pane", "working", "step 1/2"],
    ["pair · right pane", "working", ""],
  ]);
  assert.deepEqual(split({ ...active, info: "waiting for you: Ready?" }), [
    ["pair · right pane", "waiting", "waiting for you: Ready?"],
    ["pair · left pane", "working", ""],
  ]);
  assert.deepEqual(split({ status: "completed", statusPane: "right", info: "waiting for you: Ready?" }), [
    ["pair · right pane", "waiting", "waiting for you: Ready?"],
    ["pair · left pane", "idle", ""],
  ]);
  assert.deepEqual(split({ status: "active", statusPane: "right", activePanes: ["right"], info: "step 1/2", infoHideAfter: 14_400 }), [
    ["pair · right pane", "working", "step 1/2"],
    ["pair · left pane", "idle", ""],
  ]);
  assert.deepEqual(split({ status: "blocked", statusPane: "right", activePanes: ["left"], info: "waiting for you: approve Bash" }), [
    ["pair · right pane", "waiting", "waiting for you: approve Bash"],
    ["pair · left pane", "working", ""],
  ]);
});

test("time counts from the last change of group, though agterm renews its stamp on every write", () => {
  const starts = new Map();
  const seconds = (now: number, more: Session) => rowsOf([session("task", { ...more, statusChangedAt: now - 1 })], starts, now)[0].seconds;
  assert.equal(seconds(NOW, active), 1);
  assert.equal(seconds(NOW + 100, active), 101);
  assert.equal(seconds(NOW + 200, { ...active, info: "waiting for you: Ready?" }), 0);
  assert.equal(seconds(NOW + 260, { status: "completed", info: "waiting for you: Ready?" }), 60);
  rowsOf([], starts, NOW + 300);
  assert.equal(seconds(NOW + 400, active), 1, "an agent that left and came back starts again");
  const pair = session("pair", { split: true, splitForeground: ["codex"] });
  assert.deepEqual(rowsOf([pair]).map((row: Session) => row.seconds), [60.25, 0], "agterm's stamp belongs to the pane that wrote the status");
  assert.deepEqual([5, 60, 3_599, 3_600, 90_000].map(openPage().ageText), ["<1m", "1m", "59m", "1h 0m", "1d 1h"]);
});

test("the open page follows the session list and opens a session on click", async () => {
  let sessions = [session("first", active), session("second", { info: "waiting for you: <b>Bold</b> & more?" })];
  const { requests, updated, rows, agents, notice } = openPage((method) => method === "tree" ? { tree: tree(...sessions) } : {});
  let update = await updated();
  assert.equal(notice.textContent, "");
  assert.deepEqual(rows().map(({ group, name, line }) => [group, name, line]), [["waiting", "second", "waiting for you: <b>Bold</b> & more?"], ["working", "first", ""]]);
  assert.match(rows()[0].age, /^waiting /);
  const [, kept] = agents.children;
  kept.children[0].listeners[0]();
  assert.equal(JSON.stringify(requests.at(-1)), '["session.select",{"target":"first"}]');
  sessions = [session("first", { status: "completed" })];
  await update();
  update = await updated();
  assert.deepEqual(rows().map(({ group, name }) => [group, name]), [["idle", "first"]]);
  assert.equal(agents.children[0], kept, "a row keeps its element, so a click between updates still lands");
  sessions = [];
  await update();
  assert.deepEqual([rows(), notice.textContent], [[], "No agents are running."]);
});

test("the page says when it has no answer from agterm", async () => {
  const silent = openPage(() => { throw new Error("no such command"); });
  await silent.updated();
  assert.equal(silent.notice.textContent, "agterm did not answer: no such command");
  assert.equal(openPage().notice.textContent, "Open this page in agterm’s sidebar panel.");
});
