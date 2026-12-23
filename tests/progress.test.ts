import "./fixtures/compile-cache.ts";
import assert from "node:assert/strict";
import { chmodSync, existsSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test, type TestContext } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { pendingQuestion } from "../references/hooks/progress-question.mts";
import { planSteps } from "../references/hooks/progress-task.mts";
import { taskState } from "../scripts/task-state.ts";
import { deadPid } from "./fixtures/process.ts";
import { planText, root, terminal, type Host, type Payload } from "./fixtures/progress/terminal.ts";

interface RecordedEvent {
  readonly payload: Payload & { readonly hook_event_name: string };
  readonly line: string | null;
}

function recordedInCodex(part: "task" | "questions", project: string): RecordedEvent[] {
  return JSON.parse(readFileSync(join(root, "tests/fixtures/progress/codex-session.json"), "utf8").replaceAll("{project}", project))[part];
}

function testOnBothHosts(title: string, run: (t: TestContext, host: Host) => Promise<void>) {
  for (const host of ["claude", "codex"] as const) test(`${title}, in ${host}`, (t) => run(t, host));
}

describe("the task line", { concurrency: 8 }, () => {
  for (const [command, expected] of [
    ["implement-task", "step 2/3"],
    ["agents-kit:resume-task", "step 2/3"],
    ["plan-task", "planning"],
    ["review-task", "reviewing the plan"],
  ]) {
    testOnBothHosts(`${command} shows ${expected}`, async (t, host) => {
      const screen = terminal(t);
      const folder = screen.task("project/.agents/tasks/add-export", [true, false, false]);
      const agent = screen.agent(host);
      await agent.send("SessionStart", { source: "startup" });
      assert.equal(screen.line(), undefined);
      await agent.command(command, "full");
      await agent.showTask(folder);
      assert.equal(screen.line(), expected);
    });
  }

  test("a skill started by the agent sets the task, and other skills leave it", async (t) => {
    const screen = terminal(t);
    const folder = screen.task("elsewhere/add-export", [false, false]);
    const claude = screen.agent("claude");
    await claude.tool("Skill", { skill: "implement-task", args: folder });
    assert.equal(screen.line(), "step 1/2");
    await claude.tool("Skill", { skill: "commit" });
    await claude.command("review-code", "main");
    assert.equal(screen.line(), "step 1/2");
  });

  test("a slug finds its folder before any tool shows it", async (t) => {
    const screen = terminal(t);
    screen.task("store/Hub/reports/add-export", [true, true, false]);
    screen.task("store/Hub/Archive/old-export", [true], "done");
    screen.task("store/Team notes/spaced-path", [true, false, false]);
    screen.task("store/one/same-name", [false]);
    screen.task("store/two/same-name", [false]);
    screen.task("project/.agents/tasks/local-task", [false, false, false, false]);
    const claude = screen.agent("claude");
    await claude.command("implement-task", "`add-export` full + open PR");
    assert.equal(screen.line(), "step 3/3");
    await claude.command("implement-task", "local-task");
    assert.equal(screen.line(), "step 1/4");
    await claude.command("implement-task", `${screen.file("store/Team notes/spaced-path/plan.md")}, not add-export`);
    assert.equal(screen.line(), "step 2/3");
    await claude.command("implement-task", "old-export");
    assert.equal(screen.line(), "done");
    const other = screen.agent("claude", { AGTERM_SESSION_ID: "session-2", AGTERM_PANE_ID: "pane-2" });
    await other.command("implement-task", "same-name");
    assert.equal(screen.line(), "done");
  });

  test("a linked worktree finds the tasks of its main checkout", async (t) => {
    const screen = terminal(t);
    screen.task("main/.agents/tasks/add-export", [true, false]);
    screen.write(screen.file("project/.git"), `gitdir: ${screen.file("main/.git/worktrees/project")}\n`);
    await screen.agent("claude").command("implement-task", "add-export");
    assert.equal(screen.line(), "step 2/2");
  });

  testOnBothHosts("the line follows the plan until it is done", async (t, host) => {
    const screen = terminal(t);
    const folder = screen.task("store/add-export", [false, false]);
    const agent = screen.agent(host);
    await agent.command("implement-task", "add-export");
    const edit = async (checked: boolean[], status?: string) => {
      writeFileSync(join(folder, "plan.md"), planText(checked, status));
      await agent.tool("Edit", { file_path: join(folder, "plan.md") });
      return screen.line();
    };
    assert.equal(await edit([true, false]), "step 2/2");
    assert.equal(await edit([true, false], "blocked"), "blocked");
    assert.equal(await edit([true, true]), "acceptance");
    assert.equal(await edit([true, true], "in-review"), "in review");
    assert.equal(await edit([true, true], "done"), "done");
  });

  test("a tool result corrects the folder the slug named, and only the first one counts", async (t) => {
    const screen = terminal(t);
    screen.task("store/add-export", [false, false]);
    const shown = screen.task("elsewhere/add-export", [true, true, false]);
    const sibling = screen.task("elsewhere/other", [false, false, false, false]);
    const claude = screen.agent("claude");
    await claude.command("implement-task", "add-export");
    await claude.showTask(sibling, { agent_id: "a1", agent_type: "reviewer" });
    await claude.tool("Bash", {}, { stdout: `{"taskDir":"${screen.file("missing")}"}` });
    assert.match(screen.line() ?? "", /^step 1\/2/);
    await claude.send("SubagentStop", { agent_id: "a1", agent_type: "reviewer", background_tasks: [] });
    await claude.showTask(shown);
    assert.equal(screen.line(), "step 3/3");
    await claude.showTask(sibling);
    assert.equal(screen.line(), "step 3/3");
    await claude.command("review-task");
    await claude.command("implement-task", "full plan");
    assert.equal(screen.line(), "step 3/3");
  });

  test("text that only looks like a task path does not hide the real one", async (t) => {
    const screen = terminal(t);
    const folder = screen.task("elsewhere/add-export", [true, false]);
    const claude = screen.agent("claude");
    await claude.command("implement-task");
    await claude.tool("Bash", {}, { stdout: `"taskDir": "a\\xb" "taskDir": "a\nb" ${JSON.stringify({ taskDir: folder })}` });
    assert.equal(screen.line(), "step 2/2");
  });

  testOnBothHosts("a group session has no task, even after it reads its tasks", async (t, host) => {
    const screen = terminal(t);
    const folder = screen.task("store/add-export", [false, false]);
    const agent = screen.agent(host);
    await agent.command("start-group", "reports");
    await agent.showTask(folder);
    assert.equal(screen.line(), undefined);
    await agent.command("implement-task", "add-export");
    assert.equal(screen.line(), "step 1/2");
  });

  testOnBothHosts("the line leaves with its session and returns when the session resumes", async (t, host) => {
    const screen = terminal(t);
    screen.task("store/add-export", [true, false]);
    const agent = screen.agent(host);
    await agent.command("implement-task", "add-export");
    await agent.send("SessionEnd", { reason: "prompt_input_exit" });
    assert.equal(screen.line(), "");
    await agent.send("SessionStart", { source: "resume" });
    assert.equal(screen.line(), "stopped at step 2/2");
    await agent.say("go on");
    await agent.send("SessionStart", { source: "compact" });
    assert.equal(screen.line(), "step 2/2");
  });

  testOnBothHosts("a prompt that arrives with a resume shows the line at once", async (t, host) => {
    const screen = terminal(t);
    screen.task("store/add-export", [true, false]);
    const gone = await deadPid();
    const before = screen.agent(host, { PROCESSES: screen.write(screen.file("before"), `${process.pid} ${gone} sh\n${gone} 1 ${host}\n`) });
    await before.command("implement-task", "add-export");
    await before.send("SessionEnd", { reason: "other" });
    const resumed = screen.agent(host, {}, before.id);
    await resumed.say("go on");
    assert.equal(screen.line(), "step 2/2");
  });

  test("the line is sent again after agterm restarts", async (t) => {
    const screen = terminal(t);
    screen.task("store/add-export", [true, false]);
    const claude = screen.agent("claude");
    await claude.command("implement-task", "add-export");
    await claude.stop();
    screen.age("terminals", "line", 1);
    const event = () => claude.send("SubagentStop", { agent_id: "r1", agent_type: "" });
    await event();
    const sent = screen.lineCalls().length;
    screen.write(screen.environment.AGTERM_SOCKET, "");
    await event();
    assert.deepEqual([sent, ...screen.lineCalls().slice(sent).map(([, , text]) => text)], [2, "stopped at step 2/2"]);
  });

  testOnBothHosts("a new conversation clears the old line, and the old one's late end leaves the new line", async (t, host) => {
    const screen = terminal(t);
    screen.task("store/add-export", [true, false]);
    screen.task("store/other", [false]);
    const first = screen.agent(host);
    const second = screen.agent(host);
    await first.command("implement-task", "add-export");
    await second.send("SessionStart", { source: "startup" });
    assert.equal(screen.line(), "");
    await second.command("implement-task", "other");
    await first.tool("Bash");
    await first.send("SessionEnd", { reason: "resume" });
    assert.equal(screen.line(), "step 1/1");
  });

  test("every call names the session's own socket, and only a working line expires", async (t) => {
    const screen = terminal(t);
    screen.task("store/add-export", [true, false]);
    const claude = screen.agent("claude");
    await claude.command("implement-task", "add-export");
    await claude.stop();
    await claude.send("SessionEnd");
    const target = ["--target", "session-1", "--socket", screen.file("agterm socket")];
    assert.deepEqual(screen.calls(), [
      ["session", "info", "step 2/2", "--hide-after", "14400", ...target],
      ["session", "info", "stopped at step 2/2", "--hide-after", "0", ...target],
      ["session", "info", "--clear", ...target],
    ]);
  });

  test("a terminal that does not answer gets the line on the next event", async (t) => {
    const screen = terminal(t);
    screen.task("store/add-export", [true, false]);
    const claude = screen.agent("claude");
    screen.write(screen.file("unreachable"), "");
    await claude.command("implement-task", "add-export");
    await claude.tool("Bash");
    rmSync(screen.file("unreachable"));
    const refused = screen.lineCalls().length;
    await claude.tool("Bash");
    assert.deepEqual(screen.lineCalls().slice(refused).map(([, , text]) => text), ["step 2/2"]);
  });

  test("an unchanged line is sent again only after half an hour", async (t) => {
    const screen = terminal(t);
    screen.task("store/add-export", [true, false]);
    const claude = screen.agent("claude");
    await claude.command("implement-task", "add-export");
    screen.age("terminals", "line", 1);
    await claude.tool("Bash");
    assert.equal(screen.lineCalls().length, 1);
    screen.age("terminals", "line", 31);
    await claude.tool("Bash");
    assert.equal(screen.lineCalls().length, 2);
  });

  test("records stay private and are removed after 30 unused days", async (t) => {
    const screen = terminal(t);
    const claude = screen.agent("claude");
    await claude.say("hello");
    const folder = screen.file(".local/state/agents-kit/progress/conversations");
    const [old] = readdirSync(folder);
    assert.equal(statSync(join(folder, old)).mode & 0o777, 0o700);
    for (const name of readdirSync(join(folder, old))) assert.equal(statSync(join(folder, old, name)).mode & 0o777, 0o600);
    const month = (Date.now() - 31 * 24 * 60 * 60 * 1_000) / 1_000;
    utimesSync(join(folder, old), month, month);
    await screen.agent("claude").send("SessionStart", { source: "startup" });
    assert.equal(readdirSync(folder).includes(old), false);
  });
});

test("a recorded codex session shows its steps, its reviewer and its questions", async (t) => {
  const screen = terminal(t);
  const folder = screen.task("project/.agents/tasks/add-export", [false, false, false]);
  const codex = screen.agent("codex");
  const internal = screen.agent("codex");
  const requests: Promise<void>[] = [];
  for (const { payload, line } of recordedInCodex("task", codex.cwd)) {
    const { hook_event_name: event, transcript_path: transcript, tool_name: tool } = payload;
    const isRequest = event === "PermissionRequest";
    if (event === "PostToolUse" && tool === "apply_patch") writeFileSync(join(folder, "plan.md"), planText([true, false, false]));
    const sent = (transcript === null ? internal : codex).send(event, payload);
    if (isRequest) {
      requests.push(sent);
      await screen.settles(() => screen.waitsFor("blocked") > 0, "the hook waits for a dialog");
    } else await sent;
    assert.equal(screen.line() ?? null, line, `${event} ${tool ?? ""}`);
  }
  await Promise.all(requests);
  assert.equal(screen.shownTexts().some((text) => text.includes("approve")), false);
});

describe("panes and nested agents", { concurrency: 8 }, () => {
  for (const [outerHost, nestedHost, command] of [["claude", "claude", "claude -p"], ["claude", "codex", "codex exec"], ["codex", "claude", "claude -p"]] as const) test(`${command} started by the pane's ${outerHost} never touches the line`, async (t) => {
    const screen = terminal(t);
    screen.task("store/add-export", [true, false]);
    screen.task("store/other", [false, false, false]);
    screen.processes(`${process.pid} 33 ${outerHost}\n33 1 -zsh\n`);
    const outer = screen.agent(outerHost);
    await outer.command("implement-task", "add-export");
    const nestedProcesses = screen.write(screen.file("nested"), `${process.pid} 31 ${command} task\n31 32 /bin/zsh -c ${command}\n32 33 node /opt/bin/${outerHost}\n33 1 -zsh\n`);
    const nested = screen.agent(nestedHost, { PROCESSES: nestedProcesses });
    await nested.send("SessionStart", { source: "startup" });
    await nested.command("implement-task", "other");
    await nested.tool("Bash");
    await nested.stop("Shall I go on?");
    await nested.send("SessionEnd");
    await outer.tool("Bash");
    assert.deepEqual(screen.shownTexts(), ["step 2/2"]);
  });

  test("a nested agent whose launching shell has exited never touches the line", async (t) => {
    const screen = terminal(t);
    screen.task("store/add-export", [true, false]);
    screen.processes(`${process.pid} ${process.ppid} node hook-host\n${process.ppid} 12 claude\n12 13 -zsh\n13 1 login\n`);
    const outer = screen.agent("claude");
    await outer.command("implement-task", "add-export");
    const orphanProcesses = screen.write(screen.file("orphan"), `${process.pid} 1 claude -p task\n1 0 /sbin/launchd\n`);
    const orphan = screen.agent("claude", { PROCESSES: orphanProcesses });
    await orphan.send("SessionStart", { source: "startup" });
    await orphan.stop("Shall I go on?");
    assert.deepEqual(screen.shownTexts(), ["step 2/2"]);
  });

  testOnBothHosts("a conversation that began in a nested agent shows its task once the user resumes it", async (t, host) => {
    const screen = terminal(t);
    screen.task("store/add-export", [true, false]);
    const gone = await deadPid();
    const nested = screen.agent(host, { PROCESSES: screen.write(screen.file("nested"), `${process.pid} ${gone} sh\n${gone} 32 ${host} task\n32 33 /bin/zsh\n33 1 claude\n`) });
    await nested.send("SessionStart", { source: "startup" });
    await nested.say("go on");
    assert.equal(screen.line(), undefined);
    await screen.agent(host, {}, nested.id).command("implement-task", "add-export");
    assert.equal(screen.line(), "step 2/2");
  });

  test("a nested agent never looks for its pane again", async (t) => {
    const screen = terminal(t);
    screen.task("store/add-export", [true, false]);
    const nested = screen.agent("claude", { PROCESSES: screen.write(screen.file("nested"), `${process.pid} 31 claude -p task\n31 32 /bin/zsh\n32 1 claude\n`) });
    await nested.send("SessionStart", { source: "startup" });
    rmSync(screen.file("processes"));
    await nested.command("implement-task", "add-export");
    assert.equal(screen.line(), undefined);
  });

  test("the main pane's line stays in front of an overlay's", async (t) => {
    const screen = terminal(t);
    screen.task("store/add-export", [true, false]);
    const overlay = screen.agent("claude", { AGTERM_PANE_ID: undefined, AGTERM_PANE: undefined });
    await overlay.command("plan-task");
    assert.equal(screen.line(), "planning");
    const main = screen.agent("claude");
    await main.command("implement-task", "add-export");
    await overlay.tool("Read");
    assert.equal(screen.line(), "step 2/2");
  });

  test("a launcher with its agent's name counts once", async (t) => {
    const screen = terminal(t);
    screen.processes(`${process.pid} 31 /opt/claude\n31 32 claude\n32 33 -zsh\n33 34 login\n34 1 claude\n`);
    await screen.agent("claude").command("plan-task");
    assert.equal(screen.line(), "planning");
  });

  test("an unreadable process list counts the agent as the pane's own", async (t) => {
    const screen = terminal(t);
    rmSync(screen.file("processes"));
    await screen.agent("claude").command("plan-task");
    assert.equal(screen.line(), "planning");
  });

  test("a split shows the main pane unless the other agent waits", async (t) => {
    const screen = terminal(t);
    screen.task("store/add-export", [true, false]);
    screen.task("store/other", [false, false, false]);
    const side = screen.agent("codex", { AGTERM_PANE_ID: "pane-2", AGTERM_PANE: "right" });
    const main = screen.agent("claude");
    await side.command("implement-task", "other");
    assert.equal(screen.line(), "step 1/3");
    await main.command("implement-task", "add-export");
    assert.equal(screen.line(), "step 2/2");
    await side.stop("Which one?");
    assert.equal(screen.line(), "waiting for you: Which one?");
    await main.tool("Bash");
    assert.equal(screen.line(), "waiting for you: Which one?");
    await side.say("the first");
    assert.equal(screen.line(), "step 2/2");
    await main.send("SessionEnd");
    assert.equal(screen.line(), "step 1/3");
  });

  test("a split drops the text of an agent that was killed", async (t) => {
    const screen = terminal(t);
    screen.task("store/add-export", [true, false]);
    screen.task("store/other", [false, false, false]);
    const gone = await deadPid();
    const killed = screen.agent("claude", { PROCESSES: screen.write(screen.file("killed"), `${process.pid} ${gone} sh\n${gone} 1 claude\n`) });
    const side = screen.agent("claude", { AGTERM_PANE_ID: "pane-2", AGTERM_PANE: "right" });
    await killed.command("implement-task", "add-export");
    await side.command("implement-task", "other");
    assert.equal(screen.line(), "step 1/3");
  });
});

describe("running sub-agents", { concurrency: 8 }, () => {
  const agentTask = (id: string, agent_type: string) => ({ id, type: "subagent", status: "running", agent_type });

  async function working(t: TestContext, host: Host = "claude") {
    const screen = terminal(t);
    screen.task("store/add-export", [true, false]);
    const agent = screen.agent(host);
    await agent.command("implement-task", "add-export");
    return {
      ...screen,
      agent,
      starts: (agent_id: string, agent_type: string) => agent.send("SubagentStart", { agent_id, agent_type }),
      stops: (agent_id: string, agent_type: string, background_tasks: object[] = []) => agent.send("SubagentStop", { agent_id, agent_type, ...(host === "claude" && { background_tasks }) }),
    };
  }

  testOnBothHosts("sub-agents show by role and leave as they finish", async (t, host) => {
    const { agent, starts, stops, line } = await working(t, host);
    await starts("r1", "reviewer");
    assert.equal(line(), "step 2/2 · 1 reviewer");
    await starts("e1", "agents-kit:executor");
    await starts("r2", "reviewer");
    assert.equal(line(), "step 2/2 · 2 reviewers · 1 executor");
    await stops("r1", "reviewer");
    assert.equal(line(), "step 2/2 · 1 executor · 1 reviewer");
    await agent.tool("SubagentHandback", {}, {}, { agent_id: "r1", agent_type: "reviewer" });
    await stops("r2", "reviewer", [agentTask("r2", "reviewer")]);
    await stops("e1", "agents-kit:executor");
    assert.equal(line(), "step 2/2");
    await starts("x1", "Explore");
    await starts("x2", "Explore");
    assert.equal(line(), "step 2/2 · 2 Explore agents");
  });

  test("the stop of an unknown or unnamed agent changes nothing", async (t) => {
    const { starts, stops, shownTexts } = await working(t);
    await starts("r1", "reviewer");
    await stops("other", "reviewer");
    await stops("internal", "");
    await starts("internal", "");
    assert.deepEqual(shownTexts(), ["step 2/2", "step 2/2 · 1 reviewer"]);
  });

  test("a stop event adds an agent whose start was missed", async (t) => {
    const { stops, line } = await working(t);
    await stops("r1", "reviewer", [agentTask("r1", "reviewer"), agentTask("r2", "reviewer")]);
    assert.equal(line(), "step 2/2 · 1 reviewer");
  });

  test("the end of a turn keeps what still runs and drops what does not", async (t) => {
    const { agent, starts, stops, line } = await working(t);
    await starts("r1", "reviewer");
    await starts("r2", "reviewer");
    await agent.stop("Both reviewers run.", [agentTask("r2", "reviewer")]);
    assert.equal(line(), "step 2/2 · 1 reviewer");
    await stops("r2", "reviewer", [agentTask("r2", "reviewer")]);
    assert.equal(line(), "stopped at step 2/2");
    await agent.say('<agent-message from="r2">\nreport');
    assert.equal(line(), "step 2/2");
    await agent.stop("Checks run.", [{ id: "s1", type: "shell", status: "running", command: "npm test" }]);
    assert.equal(line(), "step 2/2");
    await agent.stop("All done.");
    assert.equal(line(), "stopped at step 2/2");
  });

  test("a turn that ends on an API error reads as stopped", async (t) => {
    const { agent, line } = await working(t);
    await agent.send("StopFailure", { error: "rate_limit", last_assistant_message: "API Error: try again?" });
    assert.equal(line(), "stopped at step 2/2");
    await agent.tool("Bash");
    assert.equal(line(), "step 2/2");
  });

  test("a turn that ends in codex keeps the sub-agents that still run", async (t) => {
    const { agent, starts, stops, line } = await working(t, "codex");
    await starts("r1", "reviewer");
    await agent.stop("The reviewer runs.");
    assert.equal(line(), "step 2/2 · 1 reviewer");
    await stops("r1", "reviewer");
    assert.equal(line(), "stopped at step 2/2");
  });

  testOnBothHosts("the end of a turn removes old records that ended and keeps what still runs", async (t, host) => {
    const { agent, starts, stops, line, age, recordFolder, recordNames, write } = await working(t, host);
    await starts("r1", "reviewer");
    await starts("r2", "reviewer");
    await stops("r2", "reviewer");
    await agent.tool("Bash");
    for (const [run, running] of [["over", false], ["live", true]] as const) {
      write(join(recordFolder("conversations"), `run-${run}~${String(Date.now() * 1_000).padStart(17, "0")}~1`), JSON.stringify({ role: "executor", pid: process.pid, running }));
    }
    age("conversations", "", 11);
    await agent.stop("The reviewer runs.", [agentTask("r1", "reviewer")]);
    assert.equal(line(), "step 2/2 · 1 executor · 1 reviewer");
    const left = recordNames("conversations", "").map((name) => name.split("~")[0]).filter((name) => /^(?:agent|run|result)-/.test(name));
    assert.deepEqual(left, host === "claude" ? ["run-live"] : ["agent-r1", "run-live"]);
  });

  test("a late event does not bring back a finished agent", async (t) => {
    const { agent, stops, line } = await working(t);
    const lateStart = agent.start("SubagentStart", { agent_id: "r1", agent_type: "reviewer" });
    const missedStart = agent.start("SubagentStart", { agent_id: "r2", agent_type: "reviewer" });
    await delay(300);
    await stops("r1", "reviewer");
    await agent.stop("Done.");
    await lateStart.finish();
    await missedStart.finish();
    assert.equal(line(), "stopped at step 2/2");
  });

  test("an interrupt drops the sub-agents until one shows it still runs", async (t) => {
    const { agent, starts, line } = await working(t);
    await starts("r1", "reviewer");
    await starts("r2", "reviewer");
    await agent.send("Interrupt", { source: "user", reason: "stop" });
    assert.equal(line(), "stopped at step 2/2");
    await agent.tool("Read", {}, {}, { agent_id: "r2", agent_type: "reviewer" });
    assert.equal(line(), "step 2/2 · 1 reviewer");
  });
});

describe("waiting for the user", { concurrency: 8 }, () => {
  const reviewer = (agent_id: string) => ({ agent_id, agent_type: "reviewer" });
  const question = (text: string) => ({ tool_name: "AskUserQuestion", tool_input: { questions: [{ question: text, options: [] }] } });

  test("a question dialog shows its first question until it is answered", async (t) => {
    const screen = terminal(t);
    const claude = screen.agent("claude");
    const dialog = question("Which **database**\nshould I use?");
    await claude.send("PreToolUse", dialog);
    assert.equal(screen.line(), "waiting for you: Which database should I use?");
    await claude.send("PermissionRequest", dialog);
    await claude.tool("Read", {}, {}, { agent_id: "r1", agent_type: "reviewer" });
    assert.equal(screen.line(), "waiting for you: Which database should I use?");
    await claude.send("PostToolUse", { ...dialog, tool_response: { answers: {} } });
    assert.equal(screen.line(), "");
  });

  test("a sub-agent's question ends with its answer, and the main agent's work leaves it open", async (t) => {
    const screen = terminal(t);
    const claude = screen.agent("claude");
    const dialog = { ...question("Which one?"), ...reviewer("r1") };
    await claude.send("PreToolUse", dialog);
    await claude.tool("Read");
    await claude.send("PostToolBatch", { tool_calls: [] });
    await claude.stop("The reviewer runs.", [{ id: "r1", type: "subagent", status: "running", agent_type: "reviewer" }]);
    assert.equal(screen.line(), "waiting for you: Which one?");
    await claude.send("PostToolUse", { ...dialog, tool_response: { answers: {} } });
    assert.equal(screen.line(), "");
  });

  test("a closing question stays through everything but the user's own reply", async (t) => {
    const screen = terminal(t);
    screen.task("store/add-export", [true, false]);
    const claude = screen.agent("claude");
    await claude.command("implement-task", "add-export");
    const scheduled = { session_crons: [{ id: "c1", schedule: "* * * * *", recurring: true, prompt: "check the build" }] };
    await claude.stop("The step works.\n\nShould I commit it?", [], scheduled);
    for (const prompt of ['<agent-message from="r1">\ndone', "<task-notification>\nfinished", "Another Claude session sent a message:\nhello", "check the build"]) {
      await claude.say(prompt);
      await claude.tool("Bash");
      await claude.stop("Noted.", [], scheduled);
      assert.equal(screen.line(), "waiting for you: Should I commit it?", prompt);
    }
    await claude.stop("Should I push it too?");
    assert.equal(screen.line(), "waiting for you: Should I push it too?");
    await claude.say("yes");
    assert.equal(screen.line(), "step 2/2");
  });

  test("an interrupted or dismissed dialog no longer waits", async (t) => {
    const screen = terminal(t);
    const claude = screen.agent("claude");
    await claude.send("PreToolUse", question("Which one?"));
    await claude.send("Interrupt", { source: "user", reason: "permission_denied" });
    assert.equal(screen.line(), "");
    await claude.send("PreToolUse", question("Which one?"));
    await claude.stop("You closed the dialog, so I stopped.");
    assert.equal(screen.line(), "");
  });

  test("an approval names the tool and ends when the user answers while the tool still runs", async (t) => {
    const screen = terminal(t);
    const claude = screen.agent("claude");
    screen.setStatus("blocked");
    const waiting = claude.send("PermissionRequest", { tool_name: "mcp__slack__send_message", tool_input: { text: "hi" } });
    await screen.settles(() => screen.waitsFor("idle") === 1, "the hook waits for the answer");
    assert.equal(screen.line(), "waiting for you: approve send_message");
    screen.setStatus("idle");
    await waiting;
    assert.equal(screen.line(), "");
  });

  for (const [event, status, payload] of [
    ["another tool's result", "active", { hook_event_name: "PostToolUse", tool_name: "Read", tool_input: {}, tool_response: {} }],
    ["the end of the main turn", "completed", { hook_event_name: "Stop", last_assistant_message: "The reviewer runs.", background_tasks: [{ id: "r1", type: "subagent", status: "running", agent_type: "reviewer" }] }],
    ["another agent's report", "active", { hook_event_name: "UserPromptSubmit", prompt: "<task-notification>\nfinished" }],
  ] as const) {
    test(`a sub-agent's approval outlasts ${event}`, async (t) => {
      const screen = terminal(t);
      const claude = screen.agent("claude");
      screen.setStatus("blocked");
      const waiting = claude.send("PermissionRequest", { tool_name: "Bash", tool_input: { command: "deploy" }, ...reviewer("r1") });
      await screen.settles(() => screen.waitsFor("idle") === 1, "the hook waits for the answer");
      await claude.send(payload.hook_event_name, payload);
      screen.setStatus(status);
      await delay(500);
      await claude.tool("Read", {}, {}, reviewer("r2"));
      assert.equal(screen.line(), "waiting for you: approve Bash");
      screen.setStatus("idle");
      await waiting;
      assert.equal(screen.line(), "");
    });
  }

  test("each answer ends only the oldest of several open approvals", async (t) => {
    const screen = terminal(t);
    const claude = screen.agent("claude");
    screen.write(screen.file("patient"), "");
    screen.setStatus("blocked");
    const waiting: Promise<void>[] = [];
    for (const [index, tool_name] of ["Bash", "Edit", "Write"].entries()) {
      waiting.push(claude.send("PermissionRequest", { tool_name, tool_input: {}, ...reviewer(`r${index}`) }));
      await screen.settles(() => screen.waitsFor("idle") === index + 1, "the hook waits for the answer");
    }
    for (const [index, next] of ["approve Edit", "approve Write", ""].entries()) {
      const waits = screen.waitsFor("active");
      screen.setStatus("idle");
      await waiting[index];
      await screen.settles(() => screen.waitsFor("active") >= waits + 2 - index, "the other hooks wait for the next dialog");
      assert.equal(screen.line(), next && `waiting for you: ${next}`);
      const answers = screen.waitsFor("idle");
      screen.setStatus("blocked");
      await screen.settles(() => screen.waitsFor("idle") >= answers + 2 - index, "the other hooks wait for the next answer");
    }
  });

  test("a denied call stops waiting once its batch is over, and another agent's batch changes nothing", async (t) => {
    const screen = terminal(t);
    const claude = screen.agent("claude");
    await claude.send("PermissionRequest", { tool_name: "Bash", tool_input: { command: "deploy" }, ...reviewer("r1") });
    await claude.send("PostToolBatch", { tool_calls: [] });
    await claude.send("PostToolBatch", { tool_calls: [], ...reviewer("r2") });
    assert.equal(screen.line(), "waiting for you: approve Bash");
    await claude.send("PostToolBatch", { tool_calls: [], ...reviewer("r1") });
    assert.equal(screen.line(), "");
  });

  test("the end of a turn keeps an old approval that is still open and removes the ended ones", async (t) => {
    const screen = terminal(t);
    const claude = screen.agent("claude");
    await claude.send("PermissionRequest", { tool_name: "Edit", tool_input: {}, ...reviewer("r2") });
    await claude.send("PermissionRequest", { tool_name: "Bash", tool_input: {}, ...reviewer("r1") });
    await claude.send("SubagentStop", { ...reviewer("r2"), background_tasks: [] });
    screen.age("conversations", "a", 11);
    await claude.stop("One reviewer runs.", [{ id: "r1", type: "subagent", status: "running", agent_type: "reviewer" }]);
    assert.equal(screen.line(), "waiting for you: approve Bash");
    assert.equal(screen.recordNames("conversations", "approval-").length, 1);
  });

  test("without status hooks an approval ends with its tool's result", async (t) => {
    const screen = terminal(t);
    const claude = screen.agent("claude");
    await claude.send("PermissionRequest", { tool_name: "ExitPlanMode", tool_input: { plan: "x" } });
    assert.equal(screen.line(), "waiting for you: approve the plan");
    await claude.send("PostToolUseFailure", { tool_name: "ExitPlanMode", tool_input: { plan: "x" }, error: "no" });
    assert.equal(screen.line(), "");
  });

  test("codex shows an approval only once the terminal reports the dialog", async (t) => {
    const screen = terminal(t);
    const codex = screen.agent("codex");
    const waiting = codex.send("PermissionRequest", { tool_name: "Bash", tool_input: { command: "deploy" } });
    await screen.settles(() => screen.waitsFor("blocked") > 1, "the hook keeps waiting for the dialog");
    assert.equal(screen.line(), undefined);
    screen.setStatus("blocked");
    await screen.settles(() => screen.waitsFor("idle") === 1, "the hook waits for the answer");
    assert.equal(screen.line(), "waiting for you: approve Bash");
    screen.setStatus("active");
    await waiting;
    assert.equal(screen.line(), "");
  });

  test("codex names no tool while several requests are open, and waits until the last dialog is gone", async (t) => {
    const screen = terminal(t);
    const codex = screen.agent("codex");
    screen.write(screen.file("patient"), "");
    const requests = ["apply_patch", "Bash"].map((tool_name) => ({ tool_name, tool_input: { command: tool_name } }));
    const waiting = requests.map((request) => codex.send("PermissionRequest", request));
    await screen.settles(() => screen.waitsFor("blocked") > 1, "both hooks wait for a dialog");
    screen.setStatus("blocked");
    await screen.settles(() => screen.waitsFor("idle") === 2, "both hooks wait for the answer");
    await screen.settles(() => screen.line() === "waiting for you: approve a request", "the line names no tool");
    const checks = screen.waitsFor("blocked");
    screen.setStatus("active");
    await screen.settles(() => screen.waitsFor("blocked") === checks + 2, "both hooks check for another dialog");
    screen.setStatus("blocked");
    await screen.settles(() => screen.waitsFor("idle") === 4, "the next dialog keeps both open");
    await codex.send("PostToolUse", { ...requests[0], tool_response: "Exit code: 0" });
    assert.equal(screen.line(), "waiting for you: approve Bash");
    screen.setStatus("active");
    await Promise.all(waiting);
    assert.equal(screen.line(), "");
  });

  test("in codex a closing question stays in front of an approval", async (t) => {
    const screen = terminal(t);
    const codex = screen.agent("codex");
    const waiting = codex.send("PermissionRequest", { tool_name: "Bash", tool_input: {}, ...reviewer("r1") });
    await screen.settles(() => screen.waitsFor("blocked") > 0, "the hook waits for a dialog");
    await codex.stop("Which format?");
    screen.setStatus("blocked");
    await screen.settles(() => screen.waitsFor("idle") === 1, "the hook waits for the answer");
    await codex.tool("Read", {}, {}, reviewer("r1"));
    assert.equal(screen.line(), "waiting for you: Which format?");
    screen.setStatus("active");
    await waiting;
    assert.equal(screen.line(), "waiting for you: Which format?");
  });

  test("the watch for a dialog ends with a later result of the same agent, but not with a parallel one", async (t) => {
    const screen = terminal(t);
    const codex = screen.agent("codex");
    let isOver = false;
    const waiting = codex.send("PermissionRequest", { tool_name: "Bash", tool_input: { command: "deploy" } }).then(() => (isOver = true));
    await screen.settles(() => screen.waitsFor("blocked") > 0, "the hook waits for a dialog");
    await codex.tool("Bash", { command: "ls" });
    for (const prefix of ["result-", "approval-"]) screen.age("conversations", prefix, 1);
    await codex.tool("Bash", { command: "ls" }, {}, reviewer("r1"));
    const checks = screen.waitsFor("blocked");
    await screen.settles(() => isOver || screen.waitsFor("blocked") > checks + 1, "the hook keeps waiting");
    assert.equal(isOver, false);
    await codex.tool("Bash", { command: "ls" });
    await waiting;
    assert.deepEqual(screen.shownTexts(), []);
  });

  test("the watch for a dialog ends with the request or without an answer from the terminal", async (t) => {
    const screen = terminal(t);
    const codex = screen.agent("codex");
    const patch = { tool_name: "apply_patch", tool_input: { command: "*** Begin Patch" } };
    const reviewed = codex.send("PermissionRequest", patch);
    await screen.settles(() => screen.waitsFor("blocked") > 0, "the hook waits for a dialog");
    await codex.send("PostToolUse", { ...patch, tool_response: "Exit code: 0" });
    await reviewed;
    screen.write(screen.file("unreachable"), "");
    const before = screen.waitsFor("blocked");
    await codex.send("PermissionRequest", { tool_name: "Bash", tool_input: { command: "deploy" } });
    assert.equal(screen.waitsFor("blocked"), before + 1);
    assert.deepEqual(screen.shownTexts(), []);
  });

  test("codex's questions end one by one, and the rest end with the turn", async (t) => {
    const screen = terminal(t);
    const codex = screen.agent("codex");
    const events = recordedInCodex("questions", codex.cwd);
    for (const { payload, line } of events) {
      await codex.send(payload.hook_event_name, payload);
      assert.equal(screen.line(), line);
    }
    await codex.send("PreToolUse", events[0].payload);
    assert.equal(screen.line(), "waiting for you: Tabs or spaces?");
    await codex.stop("I went on without an answer.");
    assert.equal(screen.line(), "");
  });

  test("codex keeps the open questions of an earlier call, oldest first", async (t) => {
    const screen = terminal(t);
    const codex = screen.agent("codex");
    const asks = (...titles: string[]) => codex.send("PreToolUse", { tool_name: "request_user_input_async", tool_input: { questions: titles.map((title) => ({ title, options: [] })) } });
    const answers = (question: string) => codex.say(`<send_user_message_question_reply>\n[${JSON.stringify({ question, answer: "x" })}]\n</send_user_message_question_reply>`);
    await asks("Tabs or spaces?", "Red or blue?");
    await answers("Tabs or spaces?");
    await asks("Left or right?");
    assert.equal(screen.line(), "waiting for you: Red or blue?");
    await answers("Red or blue?");
    assert.equal(screen.line(), "waiting for you: Left or right?");
    await asks("Tabs or spaces?");
    await answers("Left or right?");
    assert.equal(screen.line(), "waiting for you: Tabs or spaces?");
    await answers("Tabs or spaces?");
    assert.equal(screen.line(), "");
  });

  test("a codex sub-agent's own prompt is not the user's reply", async (t) => {
    const screen = terminal(t);
    screen.task("store/add-export", [true, false]);
    const codex = screen.agent("codex");
    await codex.command("implement-task", "add-export");
    await codex.stop("Which format?");
    await codex.send("UserPromptSubmit", { prompt: "$plan-task other", ...reviewer("r1") });
    assert.equal(screen.line(), "waiting for you: Which format?");
    await codex.say("CSV");
    assert.equal(screen.line(), "step 2/2");
  });

  test("a sub-agent's approval ends when the sub-agent does", async (t) => {
    const screen = terminal(t);
    const claude = screen.agent("claude");
    await claude.send("PermissionRequest", { tool_name: "Bash", tool_input: {}, agent_id: "r1", agent_type: "reviewer" });
    await claude.stop("The reviewer runs.", [{ id: "r1", type: "subagent", status: "running", agent_type: "reviewer" }]);
    assert.equal(screen.line(), "waiting for you: approve Bash");
    await claude.send("SubagentStop", { agent_id: "r1", agent_type: "reviewer", background_tasks: [] });
    assert.equal(screen.line(), "");
  });

  test("results end only their own request when several approvals are open", async (t) => {
    const screen = terminal(t);
    const claude = screen.agent("claude");
    const reviewer = { agent_id: "r1", agent_type: "reviewer" };
    await claude.send("PermissionRequest", { tool_name: "Bash", tool_input: { command: "ls" } });
    await claude.send("PermissionRequest", { tool_name: "Bash", tool_input: { command: "rm x" } });
    await claude.send("PermissionRequest", { tool_name: "Edit", tool_input: { file_path: "a" }, ...reviewer });
    await claude.tool("Edit", { file_path: "a" }, {}, reviewer);
    assert.equal(screen.line(), "waiting for you: approve Bash");
    await claude.tool("Bash", { command: "ls" });
    assert.equal(screen.line(), "waiting for you: approve Bash");
    await claude.tool("Bash", { command: "rm x" });
    assert.equal(screen.line(), "");
  });

  test("two sub-agents that request the same command wait separately", async (t) => {
    const screen = terminal(t);
    const claude = screen.agent("claude");
    const command = { command: "git diff" };
    const reviewers = ["r1", "r2"].map((agent_id) => ({ agent_id, agent_type: "reviewer" }));
    await Promise.all(reviewers.map((reviewer) => claude.send("PermissionRequest", { tool_name: "Bash", tool_input: command, ...reviewer })));
    await claude.tool("Bash", command, {}, reviewers[0]);
    assert.equal(screen.line(), "waiting for you: approve Bash");
    await claude.tool("Bash", command, {}, reviewers[1]);
    assert.equal(screen.line(), "");
  });

  for (const [ending, event, payload] of [
    ["its tool's result", "PostToolUse", { tool_name: "Bash", tool_input: { command: "deploy" }, tool_response: {} }],
    ["the user's prompt", "UserPromptSubmit", { prompt: "stop that" }],
    ["an interrupt", "Interrupt", { source: "user", reason: "stop" }],
  ] as const) {
    test(`an approval recorded after ${ending} does not come back`, async (t) => {
      const screen = terminal(t);
      const claude = screen.agent("claude");
      await claude.send("SessionStart", { source: "startup" });
      const request = claude.start("PermissionRequest", { tool_name: "Bash", tool_input: { command: "deploy" } });
      await delay(300);
      await claude.send(event, payload);
      await request.finish();
      assert.equal(screen.line() ?? "", "");
    });
  }

  test("a question recorded after its answer does not come back", async (t) => {
    const screen = terminal(t);
    const claude = screen.agent("claude");
    const dialog = claude.start("PreToolUse", question("Which one?"));
    await delay(300);
    await claude.send("PostToolUse", { ...question("Which one?"), tool_response: { answers: {} } });
    await dialog.finish();
    assert.equal(screen.line() ?? "", "");
    const turnEnd = claude.start("Stop", { last_assistant_message: "Shall I push it?", background_tasks: [], session_crons: [] });
    await delay(300);
    await claude.say("yes, push it");
    await turnEnd.finish();
    assert.equal(screen.line() ?? "", "");
  });

  test("no sub-agent is lost or kept when events arrive together with a question", async (t) => {
    const screen = terminal(t);
    screen.task("store/add-export", [true, false]);
    const claude = screen.agent("claude");
    await claude.command("implement-task", "add-export");
    const agents = ["r1", "r2", "r3", "r4", "r5", "r6"];
    await Promise.all([
      claude.send("PreToolUse", question("Which one?")),
      ...agents.map((agent_id) => claude.send("SubagentStart", { agent_id, agent_type: "reviewer" })),
    ]);
    assert.equal(screen.line(), "waiting for you: Which one?");
    await Promise.all(agents.slice(0, 2).map((agent_id) => claude.send("SubagentStop", { agent_id, agent_type: "reviewer", background_tasks: [] })));
    await claude.send("PostToolUse", { ...question("Which one?"), tool_response: { answers: {} } });
    assert.equal(screen.line(), "step 2/2 · 4 reviewers");
  });

  test("a slower update of an earlier event does not replace the question", async (t) => {
    const screen = terminal(t);
    screen.task("store/add-export", [true, false]);
    const claude = screen.agent("claude");
    await claude.command("implement-task", "add-export");
    const slowControl = screen.write(screen.file("bin/slow-agtermctl"), `#!/bin/sh\n: > "$HOME/held"\nwhile [ -d "$HOME" ] && [ ! -e "$HOME/released" ]; do sleep 0.02; done\nexec "${screen.environment.AGTERMCTL}" "$@"\n`);
    chmodSync(slowControl, 0o755);
    const slow = screen.agent("claude", { AGTERMCTL: slowControl }, claude.id);
    const started = slow.send("SubagentStart", { agent_id: "r1", agent_type: "reviewer" });
    await screen.settles(() => existsSync(screen.file("held")), "the earlier event sends its line");
    await claude.send("PreToolUse", question("Which one?"));
    assert.equal(screen.line(), "waiting for you: Which one?");
    screen.write(screen.file("released"), "");
    await started;
    assert.equal(screen.line(), "waiting for you: Which one?");
  });

  test("a prompt without a tool name still shows, but never replaces a named one", async (t) => {
    const screen = terminal(t);
    const claude = screen.agent("claude");
    await claude.send("Notification", { notification_type: "idle_prompt", message: "waiting" });
    assert.equal(screen.line(), undefined);
    await claude.send("Notification", { notification_type: "permission_prompt", message: "Claude needs your permission" });
    assert.equal(screen.line(), "waiting for you: approve a request");
    await claude.tool("Bash");
    assert.equal(screen.line(), "");
    await claude.send("PermissionRequest", { tool_name: "Bash", tool_input: {} });
    await claude.send("Notification", { notification_type: "permission_prompt", message: "Claude needs your permission" });
    assert.equal(screen.line(), "waiting for you: approve Bash");
  });
});

test("a final message waits only when it asks or lists an open item", () => {
  const long = `${"Should I keep the old export format for every customer who already uses it ".repeat(3)}?`;
  for (const [message, expected] of [
    ["Done.\n\nShould I push it?", "Should I push it?"],
    ["Is it red? No, all green.\n\nThe build passed.", ""],
    ["All set. Want me to commit? I would make one local commit.", "Want me to commit?"],
    ["Which one?\n\n- A: fast\n- B: safe", "Which one?"],
    ["Shall I fix them?\n\n`/fix-findings -a`", "Shall I fix them?"],
    ["I ran `curl /items?page=2`.", ""],
    ["The call:\n\n```sh\ncurl /items?\n```", ""],
    ["Run `a?b` now?", "Run a?b now?"],
    ["Read [the plan](./plan.md) — start **now**?", "Read the plan — start now?"],
    ["**Handoff**\n- **Done:** all steps.\n- **Next:** implement it with `implement-task`? Say go.\n    - `/implement-task`", ""],
    ["**Handoff**\n- **Awaiting you:** the rollout date.\n- **Next:** `/implement-task`", "the rollout date."],
    ["**Handoff**\n- **Awaiting you:**\n    - approve the *prod* run\n    - pick a name\n- **Next:** `/x`", "approve the *prod* run"],
    ["**Handoff**\n- **Awaiting you:** nothing.\n- **Next:** `/x`", ""],
    ["**Handoff**\n- **Awaiting you:** the answer below.\n\nWant me to merge it?", "Want me to merge it?"],
  ]) assert.equal(pendingQuestion(message), expected, message);
  assert.equal([...pendingQuestion(long)].length, 100);
  assert.match(pendingQuestion(long), /^Should I keep .*…$/);
});

test("steps and status match task-state.ts", () => {
  const step = (number: string, mark: string) => `### Step ${number} — Title\n\n- [${mark}] **What:** x\n- [ ] later box\n`;
  const plans = {
    simple: planText([true, false]),
    "lettered steps and a checkpoint": `**Status:** in-review\n\n${step("1", "x")}${step("3a", "X")}### Checkpoint after Step 3a\n\n- [ ] not a step\n\n${step("4", " ")}`,
    "a fenced example": `**Status:** executing\n\n\`\`\`\`markdown\n${step("9", " ")}\`\`\`\n${step("8", " ")}\`\`\`\`\n${step("1", "x")}`,
    "a commented step": `<!-- note\n${step("7", " ")}-->\n**Status:** blocked <!-- was: done -->\n\n${step("1", " ")}`,
    "comment text in code": `# P\n\n**Status:** to-do\n\nWrite \`<!--\` first.\n\n${step("1", "x")}`,
    "a step without a box": `**Status:** executing\n\n### Step 1 — A\n\ntext\n\n${step("2", "x")}`,
    "no steps": "**Status:** done\n",
    "a status inside the bold": `**Status: blocked**\n\n${step("1", " ")}`,
    "a bold status": `**Status:** **blocked**\n\n${step("1", " ")}`,
    "a status with a note": `**Status (paused):** blocked, waits for a key\n\n${step("1", " ")}`,
    "a plain status": `Status: \`in-review\`\n\n${step("1", "x")}`,
    "the bold status before a plain one": `Status: done\n**Status:** executing\n\n${step("1", " ")}`,
    "Windows line ends": planText([true, true, false]).replaceAll("\n", "\r\n"),
  };
  for (const [name, text] of Object.entries(plans)) {
    const state = taskState({ taskDir: "/task", planText: text, resultText: null, goalsText: null });
    assert.deepEqual(planSteps(text), { status: state.plan.status, checked: state.steps.map(({ checked }) => checked) }, name);
  }
});
