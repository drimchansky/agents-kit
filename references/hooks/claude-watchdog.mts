import { readFileSync } from "node:fs";
import { channel } from "./watchdog.mts";

function main() {
  const input = JSON.parse(readFileSync(0, "utf8"));
  if (input.agent_id != null || input.session_id !== process.env.CLAUDE_CODE_SESSION_ID) return;
  const session = channel("claude", input.session_id);
  if (!session) return;
  switch (input.hook_event_name) {
    case "SessionStart": {
      const signal = session.start();
      if (signal) console.log(JSON.stringify({
        hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: "agents-kit watchdog active", watchPaths: [signal] }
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
try { main(); } catch {}
