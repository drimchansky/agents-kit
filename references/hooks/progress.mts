import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { performance } from "node:perf_hooks";
import { setTimeout as delay } from "node:timers/promises";
import { currentTerminal, showLine, waitUntilBlocked, waitUntilUnblocked, type Terminal } from "./agterm.mts";
import { pendingQuestion, shortLine } from "./progress-question.mts";
import { records, removeUnused, type Facts } from "./progress-records.mts";
import { namedTask, shownTask, taskCommand, taskLabel, type TaskCommand } from "./progress-task.mts";

export type Host = "claude" | "codex";

export interface ToolCall {
  readonly name: unknown;
  readonly input: unknown;
}

export interface SubAgent {
  readonly id: unknown;
  readonly type: unknown;
}

export interface TurnEnd {
  readonly message?: unknown;
  readonly agents?: readonly SubAgent[];
  readonly isBackgroundBusy?: boolean;
  readonly scheduled?: readonly unknown[];
}

interface Line {
  readonly text: string;
  readonly waiting: boolean;
  readonly expires: boolean;
}

interface PaneAgent {
  readonly nested: boolean;
  readonly detached?: boolean;
  readonly pid?: number;
}

const WORKING_LINE_SECONDS = 4 * 60 * 60;
const REPEAT_AFTER_MICROS = 30 * 60 * 1_000_000;
const FORGET_AFTER_MICROS = 10 * 60 * 1_000_000;
const APPROVAL_SECONDS = 12 * 60 * 60;
const PROMPT_SECONDS = 5;
const REVIEW_SECONDS = 10 * 60;
const REOPEN_SECONDS = 10;
const LINE_SETTLED_MICROS = 5 * 1_000_000;
const LATE_START_MICROS = 60 * 1_000_000;
const STATUS_SETTLE_MS = 300;
const SAME_MOMENT_MICROS = 2_000_000;
const MAX_REFRESHES = 5;
const MAX_ANCESTORS = 16;
const FIRST_PROCESS = 1;
const OTHER_PROMPT = /^\s*(?:<task-notification>|<agent-message\b|Another Claude session\b)/;
const PROMPT_START = 900;
const AGENT_NAMES = /^(?:claude|codex|agy|copilot|kimi|opencode|pi|gemini|cursor-agent|aider|crush|goose)$/;
const RUNTIMES = /^(?:node|bun|deno|python3?)$/;
const PANE_EDGE = /^(?:login|agterm)$/;
const UNNAMED_APPROVAL = "approval-prompt";
const EMPTY_LINE: Line = { text: "", waiting: false, expires: false };

const micros = (milliseconds: number) => Math.round(milliseconds * 1_000);
const isSameLine = (a: Pick<Line, "text" | "expires">, b: Pick<Line, "text" | "expires">) => a.text === b.text && a.expires === b.expires;
const digest = (value: unknown) => createHash("sha256").update(typeof value === "string" ? value : JSON.stringify(value)).digest("hex").slice(0, 32);
const isText = (value: unknown): value is string => typeof value === "string" && value !== "";

function isAlive(pid: number): boolean {
  try {
    return process.kill(pid, 0);
  } catch (error) {
    return error instanceof Error && "code" in error && error.code === "EPERM";
  }
}

function programName(word = ""): string {
  return word.slice(word.lastIndexOf("/") + 1).replace(/^[-(]|\)$/g, "");
}

function agentName(command: string): string {
  const [program, script] = command.trim().split(/\s+/);
  const extra = process.env.AGTERM_AGENT_RE;
  const isAgent = (name: string) => AGENT_NAMES.test(name) || (isText(extra) && new RegExp(extra).test(name));
  const name = programName(program);
  const hosted = programName(script);
  return isAgent(name) ? name : RUNTIMES.test(name) && isAgent(hosted) ? hosted : "";
}

function processTable(): Promise<string> {
  return new Promise((resolve) => execFile("ps", ["-axo", "pid=,ppid=,command="], { timeout: 2_000, maxBuffer: 1 << 26 }, (error, output) => resolve(error ? "" : output)));
}

async function findPaneAgent(): Promise<PaneAgent> {
  try {
    const processes = new Map((await processTable()).split("\n").flatMap((row) => {
      const [, pid, parent, command] = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(row) ?? [];
      return pid ? [[Number(pid), { parent: Number(parent), command }] as const] : [];
    }));
    let owner: number | undefined;
    let previous = "";
    let pid = process.ppid;
    for (let depth = 0; depth < MAX_ANCESTORS && pid !== FIRST_PROCESS; depth += 1) {
      const found = processes.get(pid);
      if (!found || PANE_EDGE.test(programName(found.command.split(" ")[0]))) break;
      const name = agentName(found.command);
      if (name && name !== previous) {
        if (owner !== undefined) return { nested: true };
        owner = pid;
      }
      previous = name;
      pid = found.parent;
    }
    return { nested: false, detached: pid === FIRST_PROCESS, pid: owner };
  } catch {
    return { nested: false };
  }
}

function currentTask(facts: Facts): string | undefined {
  const command = facts.get("command");
  return command && (facts.get(`task-${command.at}`)?.value ?? command.value.named ?? command.value.previous);
}

function runningAgents(facts: Facts): Map<string, string> {
  const listed = facts.get("agents");
  const running = new Map<string, string>(Object.entries(listed?.value ?? {}));
  for (const [name, { at, value }] of facts) {
    if (!name.startsWith("agent-")) continue;
    const id = name.slice("agent-".length);
    if (!value.running) running.delete(id);
    else if (at > (listed?.at ?? 0)) running.set(id, value.role);
  }
  return running;
}

function runningLaunches(facts: Facts): string[] {
  return [...facts].filter(([name, { value }]) => name.startsWith("run-") && value.running && isAlive(value.pid)).map(([, { value }]) => value.role);
}

function agentCounts(roles: readonly string[]): string[] {
  const counts = new Map<string, number>();
  for (const role of roles) counts.set(role, (counts.get(role) ?? 0) + 1);
  return [...counts]
    .sort(([a, countA], [b, countB]) => countB - countA || a.localeCompare(b))
    .map(([role, count]) => {
      const name = role.slice(role.indexOf(":") + 1);
      const noun = /(?:er|or)$/.test(name) ? name : `${name} agent`;
      return `${count} ${noun}${count === 1 ? "" : "s"}`;
    });
}

function answeredAt(facts: Facts, agent = ""): number {
  const everyone = facts.get("answered")?.at ?? 0;
  if (agent === "") return Math.max(everyone, facts.get("turn-over")?.at ?? 0);
  const state = facts.get(`agent-${agent}`);
  return Math.max(everyone, state?.value.running === false ? state.at : 0);
}

function isOpenApproval(facts: Facts, name: string): boolean {
  const { at, value } = facts.get(name) ?? { at: 0, value: undefined };
  if (!value || value.state === "closed") return false;
  return at > Math.max(answeredAt(facts, value.agent), name === UNNAMED_APPROVAL ? facts.get("result")?.at ?? 0 : 0);
}

function waitingText(facts: Facts): string {
  const approval = [...facts].find(([name, { value }]) => name.startsWith("approval-") && value.state === "shown" && isOpenApproval(facts, name));
  if (approval) return approval[1].value.text;
  const { at, value } = facts.get("question") ?? { at: 0, value: undefined };
  if (!value || (value.dialog && at < answeredAt(facts))) return "";
  return value.texts.find((text: string) => (facts.get(`replied-${digest(text)}`)?.at ?? 0) < at) ?? "";
}

function lineOf(facts: Facts): Line {
  const waiting = waitingText(facts);
  if (waiting) return { text: `waiting for you: ${waiting}`, waiting: true, expires: false };
  const command: TaskCommand | undefined = facts.get("command")?.value.kind;
  if (!command || command === "group") return EMPTY_LINE;
  const label = taskLabel(command, currentTask(facts));
  const agents = agentCounts([...runningAgents(facts).values(), ...runningLaunches(facts)]);
  const turn = facts.get("turn")?.value;
  const stopped = turn?.working === false && !turn.background && agents.length === 0;
  const parts = [...(label ? [stopped ? label.stopped : label.working] : []), ...agents];
  return { text: parts.join(" · "), waiting: false, expires: !stopped };
}

function terminalLine(facts: Facts): Line {
  const lines = [...facts]
    .filter(([name, { value }]) => name.startsWith("pane-") && value.conversation && (value.pid === undefined || isAlive(value.pid)))
    .sort(([, a], [, b]) => Number(b.value.main) - Number(a.value.main))
    .map(([, { value }]) => lineOf(records("conversations", value.conversation).read()))
    .filter(({ text }) => text !== "");
  return lines.find(({ waiting }) => waiting) ?? lines[0] ?? EMPTY_LINE;
}

async function refresh(terminal: Terminal): Promise<void> {
  const screen = records("terminals", digest(terminal.session));
  let sent: Line | undefined;
  for (let attempt = 0; attempt < MAX_REFRESHES; attempt += 1) {
    const facts = screen.read();
    const line = terminalLine(facts);
    if (sent && isSameLine(sent, line)) return;
    const { at, value: shown } = facts.get("line") ?? { at: 0, value: EMPTY_LINE };
    const age = micros(Date.now()) - at;
    const isCurrent = isSameLine(shown, line) && (!line.expires || age < REPEAT_AFTER_MICROS);
    if (!sent && isCurrent && age > LINE_SETTLED_MICROS) return;
    const isShown = await showLine(terminal, line.text, line.expires ? WORKING_LINE_SECONDS : 0);
    if (!isShown || !isCurrent) screen.put("line", isShown ? { text: line.text, expires: line.expires } : {}, micros(Date.now()));
    if (!isShown) return;
    sent = line;
  }
}

export async function conversation(host: Host, sessionId: unknown, starting = false) {
  const terminal = currentTerminal();
  if (!terminal || !isText(sessionId)) return;
  const id = `${host}-${digest(sessionId)}`;
  const own = records("conversations", id);
  const screen = records("terminals", digest(terminal.session));
  const paneName = `pane-${digest(terminal.pane)}`;
  const at = micros(performance.timeOrigin);
  const known = starting ? undefined : own.read().get("agent");
  const paneAgent: PaneAgent = known?.value ?? await findOwnAgent();
  if (!known) own.put("agent", paneAgent, at);
  if (paneAgent.nested) return;

  async function findOwnAgent(): Promise<PaneAgent> {
    const found = await findPaneAgent();
    const holder = screen.read().get(paneName)?.value.pid;
    const isLeftBehind = found.detached && holder !== undefined && holder !== found.pid && isAlive(holder);
    return isLeftBehind ? { ...found, nested: true } : found;
  }

  const agentKey = (agent: unknown) => /^[\w-]{1,80}$/.test(String(agent)) ? String(agent) : digest(String(agent));
  const requestKey = ({ name, input }: ToolCall, agent: unknown) => digest([name, input, isText(agent) ? agent : ""]);
  const isWatched = ({ id: agent, type }: SubAgent) => isText(agent) && isText(type);

  function showHere() {
    screen.put(paneName, { conversation: id, main: terminal!.main, pid: paneAgent.pid }, at);
  }

  if (!screen.read().has(paneName)) showHere();

  function setAgent({ id: agent, type }: SubAgent, running: boolean) {
    own.put(`agent-${agentKey(agent)}`, { role: type, running }, at);
  }

  function startsTask(command: TaskCommand, args: unknown, cwd: unknown) {
    const facts = own.read();
    own.put("command", { kind: command, named: command === "group" ? undefined : namedTask(args, cwd), previous: command === "group" ? undefined : currentTask(facts) }, at);
    own.remove((name) => name.startsWith("task-"), at);
  }

  async function followApproval(name: string, text: string, agent: string, isCertain: boolean, isEnded: () => boolean) {
    const setState = (state: "expected" | "shown" | "closed", order: number) => own.put(name, { text, agent, state }, at + order);
    const isOpen = () => {
      const facts = own.read();
      return (facts.get(name)?.at ?? Infinity) <= at + 1 && isOpenApproval(facts, name);
    };
    const isDialogShown = async (seconds: number) => {
      for (let waited = 0; waited < seconds && isOpen(); waited += PROMPT_SECONDS) {
        const status = await waitUntilBlocked(terminal!, PROMPT_SECONDS);
        if (status !== "timed out") return status === "reached" && isOpen();
      }
      return false;
    };
    setState(isCertain ? "shown" : "expected", 0);
    if (isEnded()) return setState("closed", 2);
    if (isCertain) await refresh(terminal!);
    if (!(await isDialogShown(isCertain ? PROMPT_SECONDS : REVIEW_SECONDS))) return;
    if (!isCertain) {
      setState("shown", 1);
      await refresh(terminal!);
    }
    while ((await waitUntilUnblocked(terminal!, APPROVAL_SECONDS)) === "reached") {
      const freedAt = micros(Date.now());
      await delay(STATUS_SETTLE_MS);
      const otherResultAt = own.read().get("result")?.at ?? 0;
      if (freedAt - otherResultAt < SAME_MOMENT_MICROS && isOpen() && (await waitUntilBlocked(terminal!, REOPEN_SECONDS)) === "reached") continue;
      setState("closed", 2);
      return refresh(terminal!);
    }
  }

  return {
    refresh: () => refresh(terminal),
    start(isContinuing: boolean) {
      showHere();
      if (isContinuing) return;
      own.put("turn", { working: false }, at);
      own.put("agents", {}, at);
      own.put("answered", true, at);
      own.remove((name) => /^(?:agent|approval|run)-/.test(name), at);
      removeUnused();
    },
    end() {
      if (screen.read().get(paneName)?.value.conversation === id) screen.put(paneName, {}, at);
    },
    prompt(text: unknown) {
      const scheduled: string[] = own.read().get("schedule")?.value ?? [];
      const isUsers = !isText(text) || !(OTHER_PROMPT.test(text) || scheduled.includes(text.slice(0, PROMPT_START)));
      own.put("turn", { working: true }, at);
      if (!isUsers) return;
      showHere();
      own.put("question", { texts: [] }, at);
      own.put("answered", true, at);
    },
    command(name: unknown, args: unknown, cwd: unknown) {
      const command = taskCommand(name);
      if (command) startsTask(command, args, cwd);
    },
    asks(questions: readonly unknown[]) {
      own.put("question", { texts: questions.filter(isText).map(shortLine), dialog: true }, at);
      own.remove((name) => name.startsWith("replied-"), at);
    },
    replied(questions: readonly unknown[]) {
      for (const question of questions.filter(isText)) own.put(`replied-${digest(shortLine(question))}`, true, at);
    },
    approval(tool: ToolCall, agent: unknown, isCertain: boolean) {
      const name = String(tool.name);
      const action = name === "ExitPlanMode" ? "the plan" : name.slice(name.lastIndexOf("__") + 1).replace(/^_+/, "");
      const key = requestKey(tool, agent);
      const isEnded = () => (own.read().get(`ended-${key}`)?.at ?? 0) > at;
      return followApproval(`approval-${key}`, `approve ${shortLine(action)}`, isText(agent) ? agentKey(agent) : "", isCertain, isEnded);
    },
    async approvalPrompt() {
      if (waitingText(own.read()) === "") await followApproval(UNNAMED_APPROVAL, "approve a request", "", true, () => false);
    },
    toolEnded(tool: ToolCall, agent: SubAgent) {
      const key = requestKey(tool, agent.id);
      own.put(`ended-${key}`, true, at);
      own.remove((name) => name.startsWith("ended-"), at - LATE_START_MICROS);
      const facts = own.read();
      if (facts.has(`approval-${key}`)) own.put(`approval-${key}`, { state: "closed" }, at);
      if (isText(agent.id)) {
        const name = agentKey(agent.id);
        if (isWatched(agent) && !runningAgents(facts).has(name) && facts.get(`agent-${name}`)?.value.running !== false) setAgent(agent, true);
        return;
      }
      if (facts.get("turn")?.value.working === false) own.put("turn", { working: true }, at);
      own.put("result", true, at);
    },
    toolResult(result: unknown) {
      const command = own.read().get("command");
      if (!command || command.value.kind === "group" || command.at >= at) return;
      const name = `task-${command.at}`;
      if (own.read().has(name)) return;
      const task = shownTask(result);
      if (task) own.put(name, task, at);
    },
    agentStarted(agent: SubAgent) {
      if (isWatched(agent)) setAgent(agent, true);
    },
    agentStopped(agent: SubAgent, alsoRunning: readonly SubAgent[]) {
      if (!isWatched(agent)) return;
      setAgent(agent, false);
      const facts = own.read();
      for (const other of alsoRunning) if (isWatched(other) && !facts.has(`agent-${agentKey(other.id)}`)) setAgent(other, true);
    },
    turnEnded({ message, agents, isBackgroundBusy = false, scheduled }: TurnEnd) {
      own.put("turn", { working: false, background: isBackgroundBusy }, at);
      if (agents) {
        own.put("agents", Object.fromEntries(agents.filter(isWatched).map(({ id: agent, type }) => [agentKey(agent), type])), at);
        own.remove((name) => /^(?:agent|approval)-/.test(name), at - FORGET_AFTER_MICROS);
      }
      if (scheduled) own.put("schedule", scheduled.filter(isText).map((prompt) => prompt.slice(0, PROMPT_START)), at);
      own.put("turn-over", true, at);
      const question = isText(message) ? pendingQuestion(message) : "";
      if (question) own.put("question", { texts: [question] }, at);
    },
    interrupted() {
      own.put("turn", { working: false }, at);
      own.put("agents", {}, at);
      own.put("question", { texts: [] }, at);
      own.put("answered", true, at);
    },
    launched(run: string, role: string) {
      own.put(`run-${run}`, { role, pid: process.pid, running: true }, at);
    },
    finished(run: string, role: string) {
      own.put(`run-${run}`, { role, pid: process.pid, running: false }, micros(Date.now()));
    },
  };
}

export type Conversation = NonNullable<Awaited<ReturnType<typeof conversation>>>;
