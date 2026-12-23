import { readFileSync } from "node:fs";
import { conversation } from "./progress.mts";

const QUESTION_TOOL = "request_user_input_async";
const QUESTION_REPLY = /^<send_user_message_question_reply>\s*(\[.*\])\s*<\/send_user_message_question_reply>\s*$/s;
const SKILL_COMMAND = /^\s*\$([\w:-]+)(.*)$/s;

async function main() {
  const input = JSON.parse(readFileSync(0, "utf8"));
  if (input.transcript_path === null) return;
  const event = input.hook_event_name;
  const session = await conversation("codex", input.session_id, event === "SessionStart");
  if (!session) return;
  const agent = { id: input.agent_id, type: input.agent_type };
  const tool = { name: input.tool_name, input: input.tool_input };
  switch (event) {
    case "SessionStart":
      session.start(input.source === "compact");
      break;
    case "UserPromptSubmit": {
      if (agent.id !== undefined) break;
      const replies = QUESTION_REPLY.exec(input.prompt)?.[1];
      if (replies) {
        session.replied(JSON.parse(replies).map(({ question }: { question: unknown }) => question));
        break;
      }
      session.prompt(input.prompt);
      const [, name, args] = SKILL_COMMAND.exec(input.prompt) ?? [];
      session.command(name, args, input.cwd);
      break;
    }
    case "PreToolUse":
      if (tool.name === QUESTION_TOOL) session.asks(input.tool_input.questions.map(({ title }: { title: unknown }) => title), agent.id);
      break;
    case "PermissionRequest":
      await session.approval(tool, agent.id, false);
      break;
    case "PostToolUse":
      session.toolEnded(tool, agent);
      if (agent.id === undefined) session.toolResult(input.tool_response);
      break;
    case "SubagentStart":
      session.agentStarted(agent);
      break;
    case "SubagentStop":
      session.agentStopped(agent, []);
      break;
    case "Stop":
      session.turnEnded({ message: input.last_assistant_message });
      break;
    case "Interrupt":
      session.interrupted();
      break;
    case "SessionEnd":
      session.end();
  }
  await session.refresh();
}

main().catch(() => {});
