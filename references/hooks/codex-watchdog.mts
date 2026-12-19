import { readFileSync } from "node:fs";
import { channel } from "./watchdog.mts";

const collecting = process.argv[2] === "--collect";

function route() {
  const { CODEX_SESSION_ID, CODEX_THREAD_ID, CLAUDE_CODE_SESSION_ID } = process.env;
  if (CLAUDE_CODE_SESSION_ID !== undefined) return;
  if (collecting) return channel("codex", CODEX_SESSION_ID, CODEX_THREAD_ID);
  const input: { session_id?: unknown; agent_id?: unknown; agent_type?: unknown; hook_event_name?: unknown } = JSON.parse(readFileSync(0, "utf8"));
  const { session_id, agent_id, agent_type, hook_event_name } = input;
  if (agent_id !== undefined && (agent_id === session_id || typeof agent_type !== "string" || !agent_type)) return;
  if (agent_id === undefined && agent_type !== undefined) return;
  const thread = agent_id === undefined ? session_id : agent_id;
  if (CODEX_SESSION_ID !== undefined && CODEX_SESSION_ID !== session_id) return;
  if (CODEX_THREAD_ID !== undefined && CODEX_THREAD_ID !== thread) return;
  const inbox = channel("codex", session_id, thread);
  if (hook_event_name === "SessionEnd" && agent_id === undefined) inbox?.end();
  if (hook_event_name === "UserPromptSubmit") return inbox;
}

process.stdout.on("error", () => {});
process.stderr.on("error", () => {});
try {
  const inbox = route();
  if (collecting && !inbox) throw new Error();
  const messages = inbox?.collect();
  if (messages?.length) console.log(messages.join("\n"));
} catch (error) {
  if (collecting && !(error instanceof Error && "code" in error && error.code === "ENOENT")) {
    console.error("watchdog delivery unavailable");
    process.exitCode = 1;
  }
}
