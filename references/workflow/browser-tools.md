# Browser tools

## Choose the context

- Honor an explicitly requested browser, integration, or context.
- Use the user's session to act for the user and for regressions that depend on their accounts, integrations, or live data.
- Use an isolated context, with no stored cookies, logins, or profile data, for untrusted code.
- Ask when the request leaves the context open and signed-in state or side effects make the choice consequential.

## Connect

- Prefer Chrome DevTools MCP, unless § *Host notes* names another tool: the `chrome-devtools` server for the user's session and `chrome-devtools-isolated` for isolated work (§ *Server registration*).
- Recognize its tools by name, such as `list_pages` and `take_snapshot`. § *Host notes* gives each host's prefix or call form.
- Discover the host's browser tools, including deferred ones, before choosing another integration or reporting a browser unavailable.
- Check each integration's connection separately. One failure does not establish another's unavailability.
- Report a connection failure with its integration name and exact error.
- With Chrome DevTools MCP, confirm the page list shows the user's open tabs in their session, or none of them in isolated work. A server's saved options can select another browser.

## Act and verify

- Match the requested URL and inspect that page before acting.
- Locate elements from the page's accessibility snapshot. Use screenshots to judge visual state.
- Verify the resulting page state after each action.
- Resolve permitted side effects and cleanup from the request and established authorization before acting.
- Check whether an action completed before retrying it; avoid repeating submissions or transactions.
- When verifying UI, check console errors and failed network requests where the integration exposes them.
- Record each evidence screenshot's page, viewport, state, and observed result. Save it to a file only when asked, because the browser server can refuse the path.

## Regressions in the user's session

- Confirm the account, environment, connected integrations, and live preconditions before testing.
- Select inputs from current data using the scenario's criteria.
- Assert stable behavior and relationships. Derive expected results from the scenario and observed inputs rather than fixed historical values.
- Record the observation time, relevant starting state, changing inputs, actions, expected outcomes, observed results, and supporting evidence.
- Distinguish application failures, changed preconditions, and unavailable dependencies. Leave unexercised checks unverified.

## Server registration

When the server the task needs is missing, report it and ask the user to start a new session to load it. If the host has no entry for it, they first run the matching command, which can overwrite one. Continue with another integration only if it provides the chosen context.

```sh
<add> chrome-devtools -- npx -y chrome-devtools-mcp@latest --autoConnect --no-performance-crux
<add> chrome-devtools-isolated -- npx -y chrome-devtools-mcp@latest --isolated --no-performance-crux
```

`<add>` is `claude mcp add --scope user`, `codex mcp add`, or `agy mcp add`.

`--no-performance-crux` keeps the server from sending traced page addresses to Google. `--autoConnect` needs Chrome 144 or newer, remote debugging enabled at `chrome://inspect/#remote-debugging`, and the user's approval in Chrome.

## Host notes

### Claude Code

- MCP tools appear as `mcp__<server>__<tool>`, such as `mcp__chrome-devtools__list_pages`.
- MCP tools can be deferred. Load them through tool search before reporting them unavailable.
- For the user's session, use Claude in Chrome (`mcp__claude-in-chrome__*`), because Chrome DevTools MCP prints the address of every open tab. The user can drag an open tab into its group. Fall back to Chrome DevTools MCP when it is not connected or lacks a needed function.
- The desktop app's built-in browser is not an isolated context.

### Codex

- MCP tool prefixes can show the server name with underscores, such as `mcp__chrome_devtools__list_pages`.
- A `cua_repl` connection failure does not establish that Chrome DevTools MCP is unavailable.

### Antigravity

- MCP browser tools run through `call_mcp_tool` with `ServerName` (such as `chrome-devtools` or `chrome-devtools-isolated`) and `ToolName` (such as `list_pages` or `take_snapshot`).
- Lazy tool schemas live under `<appDataDir>/mcp/<serverName>/<toolName>.json`. Read a tool's schema before calling it.
