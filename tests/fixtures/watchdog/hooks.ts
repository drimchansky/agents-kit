const claude = {
  type: "command",
  command: `env -u NODE_OPTIONS -u NODE_V8_COVERAGE node -e 'try{require(require("path").join(require("os").homedir(),".claude","references","hooks","claude-watchdog.mts"))}catch{}'`,
};
const codex = {
  type: "command",
  command: `env -u NODE_OPTIONS -u NODE_V8_COVERAGE node -e 'try{require(require("path").join(require("os").homedir(),".codex","references","hooks","codex-watchdog.mts"))}catch{}'`,
  timeout: 3,
};

export const legacyWatchdog = (command: string) => command.slice(command.indexOf("node -e "));

export const CLAUDE_START = { hooks: [claude] };
export const CLAUDE_EVENTS = {
  CwdChanged: [{ hooks: [claude] }],
  FileChanged: [{ hooks: [{ ...claude, asyncRewake: true }] }],
  SessionEnd: [{ hooks: [claude] }],
};
export const CODEX_EVENTS = {
  UserPromptSubmit: [{ hooks: [codex] }],
  SessionEnd: [{ hooks: [codex] }],
};
