type Hooks = Readonly<Record<string, unknown>>;

const command = (host: string) =>
  `[ -n "$AGTERM_SESSION_ID" ] && env -u NODE_OPTIONS -u NODE_V8_COVERAGE node -e 'try{require(require("path").join(require("os").homedir(),".${host}","references","hooks","${host}-progress.mts"))}catch{}' >/dev/null 2>&1 || cat >/dev/null`;
const background = (host: string) => ({ type: "command", command: command(host), async: true });
const waiting = (host: string) => ({ type: "command", command: command(host), timeout: 3 });

export const CLAUDE_LINES = {
  SessionStart: { hooks: [background("claude")] },
  UserPromptExpansion: { hooks: [background("claude")] },
  UserPromptSubmit: { hooks: [background("claude")] },
  PreToolUse: { matcher: "AskUserQuestion", hooks: [background("claude")] },
  PermissionRequest: { hooks: [background("claude")] },
  Notification: { matcher: "permission_prompt", hooks: [background("claude")] },
  PostToolUse: { hooks: [background("claude")] },
  PostToolUseFailure: { hooks: [background("claude")] },
  SubagentStart: { hooks: [background("claude")] },
  SubagentStop: { hooks: [background("claude")] },
  Stop: { hooks: [background("claude")] },
  StopFailure: { hooks: [background("claude")] },
  Interrupt: { hooks: [waiting("claude")] },
  SessionEnd: { hooks: [waiting("claude")] },
};

export function withLines(hooks: Hooks, lines: Hooks): Hooks {
  const merged: Record<string, unknown> = { ...hooks };
  for (const [event, entry] of Object.entries(lines)) {
    const list = merged[event] ?? [];
    merged[event] = Array.isArray(list) ? [...list, entry] : list;
  }
  return merged;
}
