import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { lstatSync, openSync, writeFileSync } from "node:fs";
import { constants } from "node:os";
import { dirname, isAbsolute } from "node:path";
import { backoff, identity, interrupts, nestedQueue, now, queueCallers, replaceJson, TERM_GRACE_MS, workerEnvironment, workerNodeOptions } from "./heavy-run.ts";
import { INSPECT_MS, observe, ownedDescendants, workerGone, type Identity } from "./watchdog.ts";
import { localEvents } from "./watchdog-events.ts";
import { gateRecipe } from "./watchdog-recovery.ts";

const FIRST_OWNERSHIP_POLL_MS = 100;
const OWNERSHIP_POLL_MS = 1000;

function trackDescendants(leader: Identity | null, launchedAt: number, signal: AbortSignal) {
  const ownership: { leader: Identity | null; launchedAt: number; tracked: Identity[] } = { leader, launchedAt, tracked: [] };
  async function refresh() {
    if (signal.aborted) return;
    try { ownership.tracked = await ownedDescendants(leader, ownership.tracked, signal); }
    catch {}
    if (!signal.aborted) setTimeout(refresh, OWNERSHIP_POLL_MS).unref();
  }
  if (leader) setTimeout(refresh, FIRST_OWNERSHIP_POLL_MS).unref();
  return ownership;
}

function forwardToDescendants(tracked: Identity[], signal: NodeJS.Signals, delivered?: Map<number, string>) {
  for (const { pid, start } of tracked.toReversed()) {
    if (delivered?.get(pid) === start) continue;
    try {
      process.kill(pid, signal);
      delivered?.set(pid, start);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ESRCH") console.error("direct-run: descendant signal unavailable");
    }
  }
}

function running(child: ChildProcess) {
  return child.exitCode === null && child.signalCode === null;
}

async function cancel(child: ChildProcess, ownership: ReturnType<typeof trackDescendants>, forward?: NodeJS.Signals) {
  const { leader } = ownership;
  let { tracked } = ownership;
  const notified = new Map<number, string>();
  try {
    tracked = await ownedDescendants(leader, tracked);
    if (forward) forwardToDescendants(tracked, forward, notified);
  } catch { console.error("direct-run: descendant inspection unavailable"); }
  if (forward && running(child)) child.kill(forward);
  let callers: Identity[] | undefined;
  function registered() {
    try { return queueCallers(ownership.launchedAt); }
    catch { return []; }
  }
  const inQueue = (list: Identity[], { pid, group, start }: Identity) =>
    list.some(caller => caller.pid === pid && caller.group === group && caller.start === start);
  setTimeout(() => {
    callers = registered();
    if (running(child) && (!leader || !inQueue(callers, leader))) child.kill("SIGKILL");
  }, TERM_GRACE_MS).unref();
  const escalated = new Map<number, string>();
  let failures = 0;
  while (leader && (running(child) || tracked.length)) {
    await backoff(failures);
    try {
      tracked = await ownedDescendants(leader, tracked);
      failures = 0;
      if (forward && tracked.some(row => notified.get(row.pid) !== row.start)) {
        const queue = callers ?? registered();
        forwardToDescendants(tracked.filter(row => inQueue(queue, row)), forward, notified);
      }
      if (callers) {
        const survivors = tracked.filter(row => !inQueue(callers, row) || (forward && notified.get(row.pid) !== row.start));
        forwardToDescendants(survivors, "SIGKILL", escalated);
      }
    } catch {
      if (failures === 0) console.error("direct-run: waiting for descendant inspection");
      failures++;
    }
  }
}

function openRecord(path: string) {
  const dir = lstatSync(dirname(path));
  if (!dir.isDirectory() || dir.uid !== process.getuid?.() || dir.mode & 0o077) throw new Error();
  return openSync(path, "ax", 0o600);
}

type Source = "group" | "controller";

type Session = {
  env: NodeJS.ProcessEnv;
  recipe: ReturnType<typeof gateRecipe>;
  idFile: string | undefined;
  logs: string[];
  command: string;
  argv: string[];
  cancellation: AbortController;
  active?: Attempt;
  record?: number;
  groups?: number;
};

type Attempt = {
  session: Session;
  id: string;
  retry: boolean;
  child: ChildProcess;
  pid: number | undefined;
  launchedAt: number;
  controller: AbortController;
  leader: Identity | null;
  ownership: ReturnType<typeof trackDescendants> | null;
  repeatIf?: () => boolean;
};

function refuse(message: string) {
  console.error(message);
  process.exitCode = 2;
  return undefined;
}

function readOptions(args: string[]) {
  const logs: string[] = [];
  let idFile: string | undefined;
  while (args[1] && isAbsolute(args[1])) {
    if (args[0] === "--log") logs.push(args[1]);
    else if (args[0] === "--run-id-file" && !idFile) idFile = args[1];
    else break;
    args.splice(0, 2);
  }
  return { logs, idFile };
}

function prepare(args: string[]): Session | undefined {
  let env;
  try { env = workerEnvironment(workerNodeOptions(args)); }
  catch { return refuse("direct-run: worker options unavailable"); }
  const { logs, idFile } = readOptions(args);
  const [separator, command, ...argv] = args;
  if (separator !== "--" || !command) {
    return refuse("usage: node scripts/direct-run.ts [--worker-node-env] [--run-id-file <absolute-path>] [--log <absolute-path>]... -- <command> [args...]");
  }
  const recipe = env.NODE_OPTIONS === undefined && env.NODE_V8_COVERAGE === undefined ? gateRecipe(command, argv) : undefined;
  return { env, recipe, idFile, logs, command, argv, cancellation: new AbortController() };
}

async function interrupt(session: Session, signal: NodeJS.Signals, source: Source) {
  session.cancellation.abort();
  try { if (session.active) await stop(session.active, signal, source); }
  catch { console.error("direct-run: signal forwarding unavailable"); }
}

function listen(session: Session) {
  for (const signal of interrupts) process.on(signal, () => interrupt(session, signal, "group"));
  if (!process.channel) return;
  process.on("message", message => {
    const signal = interrupts.find(name => name === message);
    if (signal) interrupt(session, signal, "controller");
  });
  process.channel.unref();
}

function launchFailure(retry: boolean) {
  return retry ? "direct-run: original worker interrupted by SIGKILL (137). Retry launch failed" : "direct-run: command launch failed";
}

function writeRunId(session: Session, id: string, retry: boolean) {
  if (!session.idFile) return true;
  try {
    session.record ??= openRecord(session.idFile);
    writeFileSync(session.record, id + "\n");
    return true;
  } catch {
    console.error(launchFailure(retry), "run ID file unavailable");
    if (!retry) process.exitCode = 2;
    return false;
  }
}

function spawnWorker({ recipe, command, argv, env }: Session, retry: boolean) {
  try { return spawn(recipe ? process.execPath : command, argv, { env, stdio: "inherit", detached: !!recipe, argv0: command }); }
  catch {
    console.error(launchFailure(retry));
    if (!retry) process.exitCode = 126;
  }
}

function launch(session: Session, retry: boolean) {
  const id = randomUUID();
  if (!writeRunId(session, id, retry)) return;
  const launchedAt = Date.now();
  const child = spawnWorker(session, retry);
  if (!child) return;
  const attempt: Attempt = { session, id, retry, child, pid: child.pid, launchedAt, controller: new AbortController(), leader: null, ownership: null };
  child.on("error", (error: NodeJS.ErrnoException) => reportError(attempt, error));
  if (attempt.pid) supervise(attempt);
}

function reportError(attempt: Attempt, error: NodeJS.ErrnoException) {
  attempt.repeatIf = undefined;
  console.error(attempt.pid ? "direct-run: worker error" : launchFailure(attempt.retry), error.code);
  if (!attempt.retry && !attempt.pid) process.exitCode = error.code === "ENOENT" ? 127 : 126;
}

function leaderIdentity(pid: number) {
  try { return identity(pid, "/bin/ps", INSPECT_MS); }
  catch { return null; }
}

function recordGroup({ session, leader }: Attempt) {
  if (!session.recipe || !session.idFile) return;
  try {
    if (!leader) throw new Error();
    session.groups ??= openRecord(session.idFile + ".groups");
    writeFileSync(session.groups, `${leader.pid} ${leader.group} ${leader.start}\n`);
  } catch { console.error("direct-run: worker group record unavailable"); }
}

function supervise(attempt: Attempt) {
  const { session } = attempt;
  const started = now();
  attempt.leader = leaderIdentity(attempt.pid!);
  recordGroup(attempt);
  attempt.ownership = session.recipe ? null : trackDescendants(attempt.leader, attempt.launchedAt, attempt.controller.signal);
  session.active = attempt;
  if (attempt.retry) console.error("direct-run: original invocation-gate worker interrupted by SIGKILL (137). Retry run", attempt.id);
  attempt.child.once("exit", (code, signal) => settle(attempt, code, signal));
  watch(attempt, started);
}

function stopGroup({ child, pid }: Attempt, signal: NodeJS.Signals) {
  process.kill(-pid!, signal);
  setTimeout(() => {
    if (!running(child)) return;
    try { process.kill(-pid!, "SIGKILL"); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ESRCH") console.error("direct-run: signal forwarding unavailable");
    }
  }, TERM_GRACE_MS).unref();
}

async function stop(attempt: Attempt, signal: NodeJS.Signals, source: Source) {
  attempt.controller.abort();
  if (!attempt.ownership) return stopGroup(attempt, signal);
  attempt.session.active = undefined;
  await cancel(attempt.child, attempt.ownership, source === "controller" ? signal : undefined);
}

function release({ session, ownership }: Attempt) {
  if (session.active && ownership?.tracked.length) process.once("beforeExit", () => setImmediate(() => { session.active = undefined; }));
  else session.active = undefined;
}

async function settle(attempt: Attempt, code: number | null, signal: NodeJS.Signals | null) {
  release(attempt);
  attempt.controller.abort();
  const status = signal ? 128 + constants.signals[signal] : code ?? 1;
  if (attempt.retry) return void console.error("direct-run: retry status", status);
  process.exitCode = status;
  if (attempt.repeatIf && signal === "SIGKILL") await relaunch(attempt);
}

async function relaunch(attempt: Attempt) {
  const { cancellation } = attempt.session;
  if (await workerGone(attempt.pid!, cancellation.signal) && !cancellation.signal.aborted && attempt.repeatIf?.()) launch(attempt.session, true);
  else console.error("direct-run: worker interrupted by SIGKILL (137). Retry suppressed");
}

function stall(attempt: Attempt, recipe: () => boolean, quiet: () => boolean) {
  const unchanged = () => recipe() && quiet();
  if (attempt.controller.signal.aborted || attempt.child.killed || !unchanged()) return;
  if (attempt.child.kill("SIGKILL")) attempt.repeatIf = unchanged;
}

function watch(attempt: Attempt, started: ReturnType<typeof now>) {
  const { session: { recipe, logs }, id, retry, pid, launchedAt, controller, leader } = attempt;
  observe({
    id, phase: "direct", started, now, signal: controller.signal, command: leader,
    onStall: recipe && !retry ? quiet => stall(attempt, recipe, quiet) : undefined,
    nestedQueue: nestedQueue(pid!, launchedAt), sources: [1, 2, ...logs], publish: localEvents(id, replaceJson)
  }).catch(() => {
    attempt.repeatIf = undefined;
    console.error("watchdog observation unavailable");
  });
}

function run(args: string[]) {
  const session = prepare(args);
  if (!session) return;
  listen(session);
  launch(session, false);
}

run(process.argv.slice(2));
