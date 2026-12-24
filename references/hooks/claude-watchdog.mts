import { readFileSync } from "node:fs";
import { channel } from "./watchdog.mts";

const HOOK_GRACE_MS = 60_000;
const POLL_MS = 1_000;

function backup() {
  const { CLAUDE_CODE_SESSION_ID, CLAUDE_PID, CODEX_SESSION_ID, CODEX_THREAD_ID } = process.env;
  const routed = CODEX_SESSION_ID === undefined && CODEX_THREAD_ID === undefined;
  const session = routed ? channel("claude", CLAUDE_CODE_SESSION_ID) : undefined;
  const poll = () => {
    try {
      if (!session?.ready()) throw new Error();
      if (CLAUDE_PID) process.kill(Number(CLAUDE_PID), 0);
      const messages = session.collect(HOOK_GRACE_MS);
      if (messages.length) console.log(messages.join("\n"));
      else setTimeout(poll, POLL_MS);
    } catch (error) {
      const orphaned = error instanceof Error && "code" in error && error.code === "ESRCH";
      console.error(orphaned ? `watchdog backup lost its launching process (session ${CLAUDE_CODE_SESSION_ID})` : "watchdog delivery unavailable");
      process.exitCode = 1;
    }
  };
  poll();
}

function main() {
  const input = JSON.parse(readFileSync(0, "utf8"));
  if (input.agent_id != null || input.session_id !== process.env.CLAUDE_CODE_SESSION_ID) return;
  const session = channel("claude", input.session_id);
  if (!session) return;
  switch (input.hook_event_name) {
    case "SessionStart":
    case "CwdChanged": {
      const signal = session.start();
      const additionalContext = input.hook_event_name === "SessionStart" ? "agents-kit watchdog active" : undefined;
      if (signal) console.log(JSON.stringify({
        hookSpecificOutput: { hookEventName: input.hook_event_name, additionalContext, watchPaths: [signal] }
      }));
      break;
    }
    case "FileChanged": {
      if (input.file_path !== session.signal || input.event !== "change") return;
      const messages = session.collect();
      if (!messages.length) return;
      console.error(messages.join("\n"));
      process.exitCode = 2;
      break;
    }
    case "SessionEnd":
      session.end();
  }
}

process.stdout.on("error", () => {});
process.stderr.on("error", () => {});
if (process.argv[2] === "--wait") backup();
else try { main(); } catch {}
