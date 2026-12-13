# Probe Engines: Cross-Vendor

The engines the opt-in `-x` cross-check runs on. The contract binding every engine is `./agent-fanout.md`; `./probe-cross-check.md` selects between these two. Wait per `./delegated-waiting.md` § *How to wait*; when `skipped` is legitimate is the degrade rule in `./agent-fanout.md` § *Probe contract (every engine)*.

- **`codex`**: OpenAI Codex CLI, headless, for a Claude Code host. Requires `codex` 0.176.0 or later on PATH (`command -v codex`) and an active login. A failed login degrades to `skipped`. Check `codex --version` before listing MCP servers. For older versions, launch no Codex probe and report `Cross-check: skipped (CLI version <version> older than 0.176.0)`.

  ```bash
  codex exec --ephemeral --sandbox read-only --skip-git-repo-check \
    -c 'approval_policy="never"' -c 'notify=[]' <search mode> \
    --disable apps --disable plugins --disable hooks <server overrides> \
    -C <working-root> -o <scratch>/probe.md - < <scratch>/probe-prompt.md
  ```

  Keep user and trusted-project command rules in force. `approval_policy="never"` requests no approval prompts. Managed policy takes precedence over launch settings.

  Default `<search mode>` to `-c 'web_search="disabled"'`. Use `-c 'web_search="cached"'` only if you already know the effective configuration enables search and policy permits cached mode.

  The sandbox confines only shell commands. Before launch, list enabled MCP servers with this filter. Never print the full listing.

  ```bash
  set -o pipefail; cd <working-root> && codex mcp list --json --disable apps --disable plugins -c 'mcp_oauth_credentials_store="disabled"' 2>/dev/null | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{if(!s.trim()){console.error("listing failed");process.exit(1)}let a;try{a=JSON.parse(s)}catch{}if(!Array.isArray(a)||!a.every(x=>x&&typeof x.name==="string"&&typeof x.enabled==="boolean")){console.error("unreadable MCP listing");process.exit(1)}for(const x of a)if(x.enabled){if(!/^[\w@:\/-]+$/.test(x.name)){console.error("unsafe MCP server name");process.exit(1)}console.log(x.name)}})'
  ```

  If the command fails, launch no Codex probe and report `Cross-check: skipped (MCP servers not disabled: <reason>)`. Use the filter's message or `listing failed` for `<reason>`.

  On success, add `-c 'mcp_servers.<name>.enabled=false'` to `<server overrides>` for each printed name. Leave it empty if none printed. At launch, warn the user that unlisted Apps connections and MCP servers added or enabled after listing may still load.

- **`claude`**: Claude Code, headless, for a Codex host.

  ```bash
  cd <working-root> && claude -p --permission-mode plan \
    --no-session-persistence --setting-sources user --strict-mcp-config \
    < <scratch>/probe-prompt.md > <scratch>/probe.md
  ```

  Its output lands only at exit, so state a 30-minute silence interval at launch.

Write the filled prompt (findings verbatim) to `<scratch>/probe-prompt.md` with the file tool and pass it on stdin, never as an argument, so findings stay data. `<scratch>` is the probe's assigned scratch directory (`./agent-scratch.md` § *Assignment*), an absolute path. Launch no probe whose scratch directory is `none (<reason>)`. Launch each probe early as its own background command under `./delegated-waiting.md` § *Shell commands*, with its own `<scratch>`, pid file on a Claude Code host, and silence watch. Collect each at the merge point through its completion and exit status.
