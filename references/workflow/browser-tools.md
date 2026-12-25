# Browser tools

## Choose the context

- Honor an explicitly requested browser, integration, or context.
- Use the user's session to act for the user and for regressions that depend on their accounts, integrations, or live data.
- Use an isolated context, with no stored cookies, logins, or profile data, for untrusted code.
- Ask when the request leaves the context open and signed-in state or side effects make the choice consequential.

## Connect

- Prefer Chrome DevTools MCP: the `chrome-devtools` server for the user's session and `chrome-devtools-isolated` for isolated work. § *Server registration* gives the commands that create them.
- Recognize its tools by name, such as `list_pages` and `take_snapshot`. § *Host notes* gives each host's prefix or call form.
- Discover the host's browser tools, including deferred ones, before choosing another integration or reporting a browser unavailable.
- Check each integration's connection separately. One failure does not establish another's unavailability.
- Report a connection failure with its integration name and exact error.
- Before acting in the user's session, confirm the page list shows their open tabs rather than a browser the server launched.

## Act and verify

- List open pages, match the requested URL, and inspect that page before acting.
- Locate elements from the page's accessibility snapshot. Use screenshots to judge visual state.
- Verify the resulting page state after each action.
- Resolve permitted side effects and cleanup from the request and established authorization before acting.
- Check whether an action completed before retrying it; avoid repeating submissions or transactions.
- When verifying UI, check console errors and failed network requests where the integration exposes them.
- Save screenshots used as evidence to files, and record each one's page, viewport, and state.
- Save Chrome DevTools MCP files under a unique name in the server's temporary directory. Agents share it, and the server overwrites an existing file without an error.
- The server's own environment sets that directory: normally `/tmp` on Linux and the output of `getconf DARWIN_USER_TEMP_DIR` on macOS. If the server refuses the path, try the shell's `$TMPDIR`, then `/tmp`, then report the refusal.
- Move the files to where the evidence is kept, so screenshots of a signed-in session do not stay behind. When a sandbox blocks only the removal of an original, copy the file and report the original's path with the evidence. That is not a blocker.

## Regressions in the user's session

- Confirm the account, environment, connected integrations, and live preconditions before testing.
- Select inputs from current data using the scenario's criteria.
- Assert stable behavior and relationships. Derive expected results from the scenario and observed inputs rather than fixed historical values.
- Record the observation time, relevant starting state, changing inputs, actions, expected outcomes, observed results, and supporting evidence.
- Distinguish application failures, changed preconditions, and unavailable dependencies. Leave unexercised checks unverified.

## Server registration

The user registers both servers once per host. When the server the task needs is missing, report it and give the user the matching command. Continue with another integration only when it provides the context chosen in § *Choose the context*.

```sh
claude mcp add --scope user chrome-devtools -- npx -y chrome-devtools-mcp@latest --autoConnect
claude mcp add --scope user chrome-devtools-isolated -- npx -y chrome-devtools-mcp@latest --isolated
codex mcp add chrome-devtools -- npx -y chrome-devtools-mcp@latest --autoConnect
codex mcp add chrome-devtools-isolated -- npx -y chrome-devtools-mcp@latest --isolated
agy mcp add chrome-devtools -- npx -y chrome-devtools-mcp@latest --autoConnect
agy mcp add chrome-devtools-isolated -- npx -y chrome-devtools-mcp@latest --isolated
```

`--autoConnect` attaches to the user's running Chrome. It needs Chrome 144 or newer with remote debugging enabled at `chrome://inspect/#remote-debugging`, and Chrome asks the user to allow the connection. `--isolated` starts a temporary profile that the server removes when the browser closes.

## Host notes

### Claude Code

- MCP tools appear as `mcp__<server>__<tool>`, such as `mcp__chrome-devtools__list_pages`.
- MCP tools can be deferred. Load them through tool search before reporting them unavailable.
- When Chrome DevTools MCP cannot attach to the user's session, fall back to Claude in Chrome (`mcp__claude-in-chrome__*`).
- The desktop app's built-in browser is not an isolated context.

### Codex

- MCP tool prefixes can show the server name with underscores, such as `mcp__chrome_devtools__list_pages`.
- A `cua_repl` connection failure does not establish that Chrome DevTools MCP is unavailable.

### Antigravity

- MCP browser tools run through `call_mcp_tool` with `ServerName` (such as `chrome-devtools` or `chrome-devtools-isolated`) and `ToolName` (such as `list_pages` or `take_snapshot`).
- Lazy tool schemas live under `<appDataDir>/mcp/<serverName>/<toolName>.json`. Read a tool's schema before calling it.
