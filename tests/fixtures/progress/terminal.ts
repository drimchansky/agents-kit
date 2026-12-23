import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { TestContext } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import "../compile-cache.ts";

export const root = fileURLToPath(new URL("../../../", import.meta.url));

export type Host = "claude" | "codex";
export type Payload = Record<string, unknown>;

export function planText(checked: readonly boolean[], status = "executing"): string {
  const steps = checked.map((done, index) => `### Step ${index + 1} — Part ${index + 1}\n\n- [${done ? "x" : " "}] **What:** do part ${index + 1}\n- **Verify:** it works\n`);
  return `# Plan\n\n**Status:** ${status}\n\n## Steps\n\n${steps.join("\n")}`;
}

export function terminal(t: TestContext) {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "agents-kit-progress-")));
  t.after(() => rmSync(home, { recursive: true, force: true, maxRetries: 5 }));
  const file = (...names: string[]) => join(home, ...names);
  const write = (path: string, text: string) => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
    return path;
  };
  for (const host of ["claude", "codex"]) cpSync(join(root, "references/hooks"), file(`.${host}`, "references/hooks"), { recursive: true });
  const processes = (rows: string) => write(file("processes"), rows);
  processes(`${process.pid} 11 /usr/local/bin/claude --verbose\n11 12 -/bin/zsh\n12 1 login -fp user\n`);
  write(file("bin/ps"), '#!/bin/sh\n[ -e "$HOME/processes" ] || exit 1\ncat "${PROCESSES:-$HOME/processes}"\n');
  chmodSync(file("bin/ps"), 0o755);
  write(file("status"), "active");
  write(file(".config/agents-kit/config.json"), JSON.stringify({ taskRoots: [{ path: "~/store" }] }));

  const environment = {
    HOME: home,
    PATH: `${file("bin")}:${process.env.PATH}`,
    NODE_COMPILE_CACHE: process.env.NODE_COMPILE_CACHE,
    AGTERMCTL: join(root, "tests/fixtures/progress/agtermctl.sh"),
    AGTERM_SESSION_ID: "session-1",
    AGTERM_PANE_ID: "pane-1",
    AGTERM_PANE: "left",
    AGTERM_SOCKET: file("agterm socket"),
  };

  function calls() {
    if (!existsSync(file("calls"))) return [];
    return readFileSync(file("calls"), "utf8").split("\n").filter(Boolean).map((line) => line.split("\t").slice(0, -1));
  }

  const lineCalls = () => calls().filter(([, action]) => action === "info");
  const waitsFor = (status: string) => calls().filter((call) => call[1] === "wait" && call.includes(status)).length;

  function line(): string | undefined {
    const last = lineCalls().at(-1);
    return last && (last[2] === "--clear" ? "" : last[2]);
  }

  const shownTexts = () => lineCalls().map(([, , text]) => text).filter((text, index, texts) => text !== texts[index - 1]);

  async function settles(check: () => boolean, message: string) {
    const deadline = Date.now() + 10_000;
    while (!check()) {
      assert.ok(Date.now() < deadline, `${message}; line is ${JSON.stringify(line())}`);
      await delay(20);
    }
  }

  function agent(host: Host, overrides: NodeJS.ProcessEnv = {}, id: string = randomUUID()) {
    const cwd = file("project");
    mkdirSync(cwd, { recursive: true });
    const isCodex = host === "codex";
    const common: Payload = { session_id: id, cwd, ...(isCodex && { transcript_path: file("rollout.jsonl") }) };
    const program = `try{require(require("path").join(require("os").homedir(),".${host}","references","hooks","${host}-progress.mts"))}catch{}`;
    function start(event: string, payload: Payload = {}) {
      const child = spawn(process.execPath, ["-e", program], { cwd, env: { ...environment, ...overrides }, stdio: ["pipe", "pipe", "pipe"] });
      t.after(() => child.kill("SIGKILL"));
      let output = "";
      child.stdout.on("data", (chunk) => (output += chunk));
      child.stderr.on("data", (chunk) => (output += chunk));
      child.stdin.on("error", () => {});
      const ended = once(child, "close").then(([status]) => ({ status, output }));
      return {
        ended,
        async finish() {
          child.stdin.end(JSON.stringify({ ...common, hook_event_name: event, ...payload }));
          const result = await ended;
          if (result.status !== null) assert.deepEqual(result, { status: 0, output: "" });
        },
      };
    }
    const send = (event: string, payload?: Payload) => start(event, payload).finish();
    const say = (prompt: string) => send("UserPromptSubmit", { prompt });
    return {
      id,
      cwd,
      start,
      send,
      say,
      command: (name: string, args = "") => isCodex
        ? say(`$${name} ${args}`.trim())
        : send("UserPromptExpansion", { command_name: name, command_args: args, prompt: `/${name} ${args}`.trim() }),
      tool: (tool_name: string, tool_input: Payload = {}, tool_response: unknown = {}, more: Payload = {}) => send("PostToolUse", { tool_name, tool_input, tool_response, ...more }),
      showTask: (taskDir: string, more: Payload = {}) => {
        const output = JSON.stringify({ taskDir, plan: {} });
        return send("PostToolUse", {
          tool_name: "Bash",
          tool_input: { command: "node task-state.ts" },
          tool_response: isCodex ? output : { stdout: output, stderr: "" },
          ...more,
        });
      },
      stop: (last_assistant_message = "Done.", background_tasks: readonly Payload[] = [], more: Payload = {}) =>
        send("Stop", { last_assistant_message, ...(!isCodex && { background_tasks, session_crons: [] }), ...more }),
    };
  }

  function recordFolder(kind: "conversations" | "terminals") {
    const [id] = readdirSync(file(".local/state/agents-kit/progress", kind));
    return file(".local/state/agents-kit/progress", kind, id);
  }

  const recordNames = (kind: "conversations" | "terminals", prefix: string) => readdirSync(recordFolder(kind)).filter((name) => name.startsWith(prefix));

  function age(kind: "conversations" | "terminals", prefix: string, minutes: number) {
    for (const record of recordNames(kind, prefix)) {
      const [name, at, writer] = record.split("~");
      renameSync(join(recordFolder(kind), record), join(recordFolder(kind), `${name}~${String(Number(at) - minutes * 60_000_000).padStart(17, "0")}~${writer}`));
    }
  }

  function task(path: string, checked: readonly boolean[], status?: string) {
    const folder = file(path);
    write(join(folder, "plan.md"), planText(checked, status));
    return folder;
  }

  return { home, file, write, environment, processes, calls, lineCalls, waitsFor, line, shownTexts, settles, recordFolder, recordNames, age, agent, task, setStatus: (status: string) => write(file("status"), status) };
}
