import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export type Activity = "working" | "asking" | "stopped" | "idle";
export type AgentProgram = "claude" | "codex";

export interface TerminalSession {
  readonly id: string;
  readonly name: string;
  readonly activity: Activity;
  readonly changedAt: number | null;
}

export interface Terminal {
  sessions(): Promise<TerminalSession[]>;
  open(session: { readonly name: string; readonly cwd: string }): Promise<string>;
  type(id: string, line: string): Promise<void>;
  missingHooks(program: AgentProgram): string | null;
}

interface TreeSession {
  readonly id?: unknown;
  readonly name?: unknown;
  readonly parent?: unknown;
  readonly status?: unknown;
  readonly statusChangedAt?: unknown;
}

const REPLY_TIMEOUT_MS = 5_000;
const ACTIVITIES: ReadonlyMap<unknown, Activity> = new Map<unknown, Activity>([
  ["active", "working"],
  ["blocked", "asking"],
  ["completed", "stopped"],
  [undefined, "idle"],
]);
const TURN_EVENTS = ["UserPromptSubmit", "Stop"];
const CODEX_HOOK_COMMANDS = [
  /^[^#\n]*agterm-codex-status[^\n]*user-prompt-submit/m,
  /^[^#\n]*agterm-codex-status[^\n]*\bstop\b/m,
];

function readOrEmpty(path: string): string {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return "";
  }
}

function claudeHooksInstalled(home: string, env: NodeJS.ProcessEnv): boolean {
  try {
    const { hooks } = JSON.parse(readFileSync(join(env.CLAUDE_CONFIG_DIR || join(home, ".claude"), "settings.json"), "utf8"));
    return TURN_EVENTS.every((event) => JSON.stringify(hooks?.[event] ?? null).includes("agterm-claude-status"));
  } catch {
    return false;
  }
}

function codexHooksInstalled(home: string, env: NodeJS.ProcessEnv): boolean {
  const dir = env.CODEX_HOME || join(home, ".codex");
  const text = ["config.toml", "hooks.json"].map((file) => readOrEmpty(join(dir, file))).join("\n");
  return CODEX_HOOK_COMMANDS.every((command) => command.test(text));
}

function readSession(node: TreeSession): TerminalSession & { readonly parent: string | null } {
  const { id, name, parent, status, statusChangedAt } = node;
  if (typeof id !== "string" || typeof name !== "string") throw new Error("agterm listed a session without an id or a name");
  const activity = ACTIVITIES.get(status);
  if (activity === undefined) throw new Error(`agterm reported an unknown status for "${name}": ${JSON.stringify(status)}`);
  if (typeof statusChangedAt !== "number" && activity !== "idle") throw new Error(`agterm reported no status time for "${name}"`);
  return {
    id,
    name,
    parent: typeof parent === "string" ? parent : null,
    activity,
    changedAt: typeof statusChangedAt === "number" ? statusChangedAt * 1_000 : null,
  };
}

export function connect(env: NodeJS.ProcessEnv): Terminal {
  const { AGTERM_SESSION_ID: self, AGTERM_WINDOW_ID: window, AGTERM_SOCKET: socket } = env;
  if (!self || !window) throw new Error("this session doesn't run inside agterm");

  const control = (args: readonly string[], input = ""): Promise<any> => new Promise((resolve, reject) => {
    const target = ["--json", "--window", window, ...(socket ? ["--socket", socket] : [])];
    const child = execFile(env.AGTERMCTL || "agtermctl", [...args, ...target], {
      env, timeout: REPLY_TIMEOUT_MS, maxBuffer: 64 * 1024 * 1024,
    }, (error, stdout, stderr) => {
      if (error) {
        const reason = error.killed ? `no answer within ${REPLY_TIMEOUT_MS / 1_000} seconds` : stderr.trim() || error.message;
        reject(new Error(`agterm didn't answer: ${reason}`));
        return;
      }
      try {
        resolve(JSON.parse(stdout).result);
      } catch {
        reject(new Error("agterm's answer isn't readable JSON"));
      }
    });
    child.stdin?.on("error", () => {});
    child.stdin?.end(input);
  });

  const tree = async () => {
    const workspaces = (await control(["tree"]))?.tree?.workspaces;
    if (!Array.isArray(workspaces)) throw new Error("agterm's session list has no workspaces");
    const all = workspaces.flatMap((workspace) => (workspace.sessions ?? []).map(readSession));
    const own = all.find((session) => session.id === self);
    if (own === undefined) throw new Error("agterm's session list doesn't hold this session");
    const root = own.parent ?? own.id;
    return { root, companions: all.filter((session) => session.parent === root && session.id !== self) };
  };

  return {
    sessions: async () => (await tree()).companions,
    open: async ({ name, cwd }) => {
      const { root } = await tree();
      const id = (await control(["session", "new", "--parent", root, "--no-select", "--cwd", cwd, "--name", name]))?.id;
      if (typeof id !== "string") throw new Error("agterm didn't name the session it opened");
      return id;
    },
    type: async (id, line) => {
      await control(["session", "type", "--stdin", "--target", id], `${line}\n`);
    },
    missingHooks: (program) => {
      const home = env.HOME || homedir();
      const installed = program === "claude" ? claudeHooksInstalled(home, env) : codexHooksInstalled(home, env);
      const label = program === "claude" ? "Claude Code" : "Codex";
      return installed ? null : `agterm's status hooks for ${label} aren't installed (agterm: Help > Install Agent Status Hooks)`;
    },
  };
}
