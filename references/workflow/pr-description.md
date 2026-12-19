# PR description

Load for `review-code -d` and for the drafting path of `update-pr-description`. Under `review-code`, drafting remains session-owned on delegated and inline passes.


`review-code` drafts only with `-d`, and only where the object has a PR of its own to carry the description: the current branch's diff, a range whose `b` is that branch's HEAD and whose `merge-base(a, b)` is that branch's own base, or the open PR the PR form names. Elsewhere the draft is refused with the one line the `-d` flag entry fixes, the review still rendering in full. On the branch the draft is made whether or not an open PR exists. `update-pr-description` drafts for the open PR its `../../skills/update-pr-description/SKILL.md` § *Drafting path* selects.

Before drafting under `review-code`, the session reads the entire resolved object's diff using Setup's recorded merge-base and head. This also applies under `-i`: read the whole object, not only the review delta. Read file by file in `Change map` order, then cover any changed files absent from that map. Keep the return's `Change map`, `Summary`, findings, and Setup's extracted links as additional inputs (the session's own evidence on an inline pass). With `-s`, draft instead from the return's `Change map` and `Summary` and the links Setup extracted (the session's own map and fetched links on an inline pass). Read the object's diff only where those leave an intent unclear. Under `-i`, that read takes the whole object's diff, not the delta's.

`update-pr-description` reads the complete `gh pr diff <number>` output, file by file in the PR's file-list order. Use the PR's commit messages and file list as additional context. The URLs in its title, body, and commits are its extracted links. With `-s`, draft instead from the PR's commit messages and file list as `gh` returns them, with those extracted links. Read `gh pr diff <number>` only where those leave an intent unclear. If GitHub cannot return the diff, take `../../skills/update-pr-description/SKILL.md` § *Drafting path*'s stop outcome.

Print the `Title:` line on its own line, then the body in a fenced block below it. The `Title:` line never enters the fence.

Title line:

- **Shape:** `Title: <live title> → <drafted title>` when Setup read an open PR, its live title taken from that PR context. Otherwise, `Title: <drafted title>`, whether no open PR exists or the lookup was skipped or failed. `update-pr-description` always reads an open PR, so it uses the first shape.
- **Drafted title:** follow the **First line** rule in `../../skills/commit/SKILL.md` § *Process* step 1. Take the prefix, ticket key, and capitalization from the recent merged PR titles that `gh pr list --state merged --limit 10 --json title` returns. When `gh` is missing, or that lookup fails or returns an empty list, `review-code` takes them from `git log --no-merges --oneline -10 <base>`, `<base>` being the base Setup determined. `update-pr-description` instead takes them from the base branch's recent non-merge commit titles: `gh api 'repos/{owner}/{repo}/commits?sha=<baseRefName>&per_page=30' --jq '.[] | select(.parents | length == 1) | .commit.message | split("\n")[0]'`, using the first ten. When that read fails too, it follows the **First line** rule alone. Word the title under `../../CORE_RULES.md` § *Outside text*.
- **No arrow:** the drafted title never contains `→`. `../../skills/update-pr-description/SKILL.md` § *Preconditions — stop if unmet* splits the line at its last arrow.

Body format:

```
Task: <primary ticket/issue link>
<other relevant links — one per line, each prefixed with its kind: Docs:, Design:, Related PR:, Dashboard:, …>

<description body>
```

- **Task line:** the primary ticket or issue link, sourced in order from a link the user gave, the open PR's current `Task:` line, an issue-tracker URL among the extracted links, or a ticket key in the branch name (the PR's `headRefName` on the PR form and under `update-pr-description`) or commit trailers. Use the current line only when its value is neither empty nor a `<…>` placeholder. Otherwise continue with the next source. Keep the current line's usable value as written, including an explicit `none`. Never fabricate a URL. With no source found, omit the line.
- **Other links:** the remaining gathered URLs, one per line, most important first, each prefixed with a short kind label. Omit when there are none.
- **Header:** the Task line, then the other links. When both are omitted, the body opens with the description and no blank line.
- **Body:** explain the change to an experienced engineer on the project who has not seen it. Use these sections in order: Overview, Try it, Data changes, Interface changes, Read closely, Compromises. Omit a section when the change has nothing to say there. A change with content only for Overview has only that section after any header. Name the change, not the task files behind it, under `../../CORE_RULES.md` § *Outside text*.
- If the repo defines `.github/PULL_REQUEST_TEMPLATE.md`, retain its sections and place the explainer inside its main description section. Put Try it in the template's testing section when it has one. Keep any Task/links header at the top without duplicating a link the template has a field for.
- No AI attribution footer, even if a harness default asks for one.

Section content:

- **Overview:** state what works differently, for whom, and why. Keep functions, files, and other identifiers out of the visible summary. Walk through the details in the order a reviewer should read the change, not file order. Explain the change, not the language or framework.
- **Try it:** give clicks and required state, or a command or request, traced to repository scripts, README, or documented commands. Omit the section when no step can be traced. Do not invent prerequisites or commands.
- **Data changes:** include only persisted or outgoing data changes. State whether old data still reads correctly and name any required backfill or deploy step. Omit the section for in-memory state alone.
- **Interface changes:** explain what callers must do differently for each changed module, public function, endpoint, or file or config contract.
- **Read closely:** list at most three places where a mistake costs most, most dangerous first. For each, name the concrete situation that breaks it, who is affected, and what to check. Keep only situations traced in the diff; omit unsupported suspicions.
- **Compromises:** explain each deliberate trade-off and its cost. Give each item a visible `Likely`, `Possible`, or `Unlikely` line describing how likely its trigger is. Trace the trade-off and trigger to the change; omit an unsupported item.
- Read closely and Compromises state facts without severity markers or an approval verdict. They may repeat supported review findings when drafting under `review-code -d`.

Rendering:

- Open with the Overview summary after any header, without an Overview heading. Give each other section a `###` heading, nested as needed inside a repository template.
- Keep each section's one- or two-paragraph summary visible, followed by a collapsed `<details>` block. Use `<summary>Walkthrough</summary>` for Overview details.
- Read closely and Compromises use one visible bullet per item, each with its own details block. Keep each likelihood line outside that block.
- Leave a blank line after `</summary>` so Markdown inside the block renders. Omit the `open` attribute.
- Explain the code in prose inside the corresponding details block. Quote no changed lines. Name a file only when the reader needs to open it. Include no commit permalinks or links to the PR's Files tab.
- Put a Mermaid diagram inside Overview details when it explains a changed flow or structure the prose cannot show. Omit it otherwise.
- When printing the body for copying, use an outer fence longer than any fence inside it. The outer fence is not part of the PR body.

Example:

````markdown
Task: https://acme.atlassian.net/browse/CRM-123
Docs: https://acme.notion.site/csv-export-spec

Contacts export now streams rows to the download as they become available.
People exporting large accounts can start receiving the file without
waiting for every contact to load into server memory.

<details><summary>Walkthrough</summary>

Read the row iterator before the response handler. The handler forwards
each chunk and passes a disconnect signal back to the iterator.

The export used to load every contact with `loadAllContacts` before
building the CSV. It now hands `iterContacts` to `streamCsv`, and the
iterator reads contacts in batches until the abort signal fires.

The forward path carries rows; the return path stops database reads when
the download closes.

```mermaid
flowchart LR
  Iterator[Row iterator] --> CSV[CSV stream] --> Browser[Download]
  Browser -->|disconnect| Abort[Abort signal]
  Abort --> Iterator
```

</details>

### Interface changes

The export helper returns a stream. Callers must forward it without
collecting every row first.

<details><summary>Caller change</summary>

`contactsCsv` now takes the request's abort signal as a second argument.
It returns a stream instead of the complete CSV. The caller passes
`request.signal`, no longer awaits the call, and hands the returned
stream to the response without collecting rows.

</details>

### Read closely

- A disconnected download must stop the row iterator. Otherwise large
  exports keep the database busy after the caller has left. Check that
  cancellation reaches the query and releases its cursor.

  <details><summary>Cancellation check</summary>

  Follow `request.signal` through `contactsCsv` to the iterator. Confirm
  cursor cleanup runs when streaming stops before the last row.

  </details>

### Compromises

- Streaming bounds memory use, but a failure after the first chunk leaves
  the caller with a partial file instead of a replacement error response.

  Possible — a database read or connection can fail during a long export.

  <details><summary>Failure after streaming starts</summary>

  The handler has already sent response headers by then. It closes the
  stream on failure; the caller must retry the download.

  </details>
````
