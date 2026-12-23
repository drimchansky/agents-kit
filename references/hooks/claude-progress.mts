import { readFileSync } from "node:fs";
import { conversation, type SubAgent } from "./progress.mts";

const QUESTION_TOOL = "AskUserQuestion";

interface BackgroundTask {
  readonly id: string;
  readonly type: string;
  readonly status: string;
  readonly agent_type?: string;
}

function runningAgents(tasks: readonly BackgroundTask[]): SubAgent[] {
  return tasks.filter(({ type, status }) => type === "subagent" && status === "running").map(({ id, agent_type: type }) => ({ id, type }));
}

async function main() {
  const input = JSON.parse(readFileSync(0, "utf8"));
  const event = input.hook_event_name;
  const session = await conversation("claude", input.session_id, event === "SessionStart");
  if (!session) return;
  const agent = { id: input.agent_id, type: input.agent_type };
  const tool = { name: input.tool_name, input: input.tool_input };
  const questions = tool.name === QUESTION_TOOL ? [input.tool_input.questions[0].question] : [];
  const tasks: BackgroundTask[] = input.background_tasks ?? [];
  switch (event) {
    case "SessionStart":
      session.start(input.source === "compact");
      break;
    case "UserPromptExpansion":
      session.prompt(input.prompt);
      session.command(input.command_name, input.command_args, input.cwd);
      break;
    case "UserPromptSubmit":
      session.prompt(input.prompt);
      break;
    case "PreToolUse":
      if (questions.length > 0) session.asks(questions, agent.id);
      break;
    case "PermissionRequest":
      if (tool.name !== QUESTION_TOOL) await session.approval(tool, agent.id, true);
      break;
    case "Notification":
      if (input.notification_type === "permission_prompt") await session.approvalPrompt();
      break;
    case "PostToolUse":
    case "PostToolUseFailure":
      session.toolEnded(tool, agent);
      session.replied(questions);
      if (agent.id !== undefined) break;
      if (event === "PostToolUseFailure") break;
      if (tool.name === "Skill") session.command(input.tool_input.skill, input.tool_input.args, input.cwd);
      else session.toolResult(input.tool_response);
      break;
    case "PostToolBatch":
      session.toolsResolved(agent.id);
      break;
    case "SubagentStart":
      session.agentStarted(agent);
      break;
    case "SubagentStop":
      session.agentStopped(agent, runningAgents(tasks));
      break;
    case "Stop":
      session.turnEnded({
        message: input.last_assistant_message,
        agents: runningAgents(tasks),
        isBackgroundBusy: tasks.some(({ type, status }) => type !== "subagent" && status === "running"),
        scheduled: (input.session_crons ?? []).map(({ prompt }: { prompt?: unknown }) => prompt),
      });
      break;
    case "StopFailure":
      session.turnEnded({});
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
