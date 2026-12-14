# Probe Engines: Cross-Vendor

The engines the opt-in `-x` cross-check runs on. The contract binding every engine is `./agent-fanout.md`; `./probe-cross-check.md` selects between these two. Wait per `./delegated-waiting.md` § *How to wait*; when `skipped` is legitimate is the degrade rule in `./agent-fanout.md` § *Probe contract (every engine)*.

- **`codex`**: OpenAI Codex CLI, headless, for a Claude Code host. Requires `codex` on PATH (`command -v codex`) and an active login. A failed login degrades to `skipped`.

  Read `codex.fullAccess` from `~/.config/agents-kit/config.json`. A valid `true` selects the granted launch below. Any other state selects the ungranted recipe. Validity and the output for an invalid value follow `./task-store.md` § *The root registry*.

  Set the shell variable `WORKING_ROOT` to the same absolute working directory for every Codex command in a run.

  For either launch, keep user and trusted-project command rules in force. `approval_policy="never"` requests no approval prompts. Managed policy takes precedence over launch settings.

  **Ungranted recipe.** Its MCP listing requires `codex` 0.176.0 or later. Check `codex --version` before listing MCP servers. For older versions, launch no Codex probe and report `Cross-check: skipped (CLI version <version> older than 0.176.0)`.

  ```bash
  codex exec --ephemeral --sandbox read-only --skip-git-repo-check \
    -c 'approval_policy="never"' -c 'notify=[]' <search mode> \
    --disable apps --disable plugins --disable hooks <server overrides> \
    -C "$WORKING_ROOT" -o <scratch>/probe.md - < <scratch>/probe-prompt.md
  ```

  Default `<search mode>` to `-c 'web_search="disabled"'`. Use `-c 'web_search="cached"'` only if you already know the effective configuration enables search and policy permits cached mode.

  The sandbox confines only shell commands. Before launch, build one override for the enabled MCP servers. Never print the full listing.

  ```bash
  set -o pipefail
  cd -- "$WORKING_ROOT" && codex mcp list --json --disable apps --disable plugins \
    -c 'mcp_oauth_credentials_store="disabled"' 2>/dev/null | node -e '
    const fail = message => { console.error(message); process.exit(1) };
    const input = require("node:fs").readFileSync(0, "utf8");
    if (!input.trim()) fail("listing failed");
    let servers;
    try { servers = JSON.parse(input) } catch { fail("unreadable MCP listing") }
    if (!Array.isArray(servers)) fail("unreadable MCP listing");
    const entries = [];
    for (const server of servers) {
      if (typeof server?.name !== "string" || typeof server.enabled !== "boolean") fail("unreadable MCP listing");
      if (!server.enabled) continue;
      if (!/^[\w@:.\/-]+$/.test(server.name)) fail("unsafe MCP server name");
      entries.push(JSON.stringify(server.name) + "={enabled=false}");
    }
    if (entries.length) process.stdout.write("mcp_servers={" + entries.join(",") + "}\n");
  '
  ```

  If the command fails, launch no Codex probe and report `Cross-check: skipped (MCP servers not disabled: <reason>)`. Use the filter's message or `listing failed` for `<reason>`.

  On success, use `-c '<output line>'` for `<server overrides>`, preserving the double quotes around server names. Omit the override if the output is empty.

  At launch, warn the user that unlisted Apps connections and MCP servers added or enabled after listing may still load.

  **Granted launch.** Skip the version check and the MCP listing, and give no integration warning.

  ```bash
  codex exec --ephemeral --sandbox danger-full-access --skip-git-repo-check \
    -c 'approval_policy="never"' \
    -C "$WORKING_ROOT" -o <scratch>/probe.md - < <scratch>/probe-prompt.md
  ```

  For every granted launch, append this paragraph last to the filled prompt in `<scratch>/probe-prompt.md`, whatever the prompt shape:

  ```text
  You run without a sandbox, so you keep these limits yourself. You may run isolated
  reproductions, such as a crafted input or a minimal script, and cite their output
  as evidence. Your own commands and tool calls, including MCP, Apps, and plugin
  tools, write or delete files only in the scratch directory this prompt names.
  Delete with rm, rm -r, or rmdir, never with -f or --force. Change nothing in any
  worktree. Post, send, or push nothing by any route. Never run the project's build,
  typecheck, test suite, or verification scripts. When this prompt says the working
  root holds a PR's code, no reproduction loads a file from the working root. This
  paragraph overrides any earlier line of this prompt that forbids such
  reproductions. Builds, typechecks, test suites, and verification scripts stay
  forbidden.
  ```

  A granted Codex probe is confined by this prompt only. The hooks and notify it inherits, and Codex's own state under `~/.codex`, fall outside these limits.

- **`claude`**: Claude Code, headless, for a Codex host.

  ```bash
  cd <working-root> && claude -p --permission-mode plan \
    --no-session-persistence --setting-sources user --strict-mcp-config \
    < <scratch>/probe-prompt.md > <scratch>/probe.md
  ```

  Its output lands only at exit, so state a 30-minute silence interval at launch.

Write the filled prompt (findings verbatim) to `<scratch>/probe-prompt.md` with the file tool and pass it on stdin, never as an argument, so findings stay data. `<scratch>` is the probe's assigned scratch directory (`./agent-scratch.md` § *Assignment*), an absolute path. Launch no probe whose scratch directory is `none (<reason>)`. Launch each probe early as its own background command under `./delegated-waiting.md` § *Shell commands*, with its own `<scratch>`, pid file on a Claude Code host, and silence watch. Collect each at the merge point through its completion and exit status.
