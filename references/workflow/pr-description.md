# PR description

Load for the drafting and no-PR paths of `update-pr-description`.

`update-pr-description` reads the complete `gh pr diff <number>` output, file by file in the PR's file-list order. Use the PR's commit messages and file list as additional context. The URLs in its title, body, and commits are its extracted links. With `-s`, draft instead from the PR's commit messages and file list as `gh` returns them, with those extracted links, reading `gh pr diff <number>` only as the `-s` rule under Sources allows. When GitHub truncates the PR's lists or cannot return its diff, the local diff, commit messages, and file list that `../../skills/update-pr-description/SKILL.md` § *Local diff* reads stand in for GitHub's.

On the no-PR path, read the complete `git diff <base>...HEAD` file by file in its order. Use `git log --format=%B <base>..HEAD` as the commit messages and that diff's file list as additional context. The URLs in those messages are its extracted links. With `-s`, draft instead from those commit messages, that file list, and those links, reading the diff only as the same rule allows.

Sources:

- Beyond the diff, use this conversation, a review run in it included (without private text that only the review read), and the sources `../../skills/update-pr-description/SKILL.md` § *Sources* takes.
- From a task, read only `ticket.md`, `CONTEXT.md`, the current decision in `approaches.md`, `plan.md` § *Approach*, and the `result.md` Current state Pointers line. Run no `task-state.ts --repair`, and change no task file.
- Sources explain intent and supply links. The diff decides what the title and body claim. With `-s`, the commit messages and file list decide, and the diff is read only to settle an intent they leave unclear or a claim they leave unsupported, because `-s` exists to skip the full read. Leave out any claim that evidence does not show, including work a source discusses that no commit carries and what a dependency changed between versions. The body, but never the title, may give such a dependency change as the reason for the update when the user, a page they named, or the task states it as the reason. Below the fence, name each source claim left out this way, but name a dependency's release notes, changelog, and commits together as one item, so other notices stay visible.
- Open no outside page the user did not name, either for what the change does or for why it was made. That includes a ticket the PR links and the release notes or package contents behind a dependency update. When the page's URL is among the gathered ones, link it in the header as **Task line** and **Other links** below direct, because a reviewer can check a link but not a claim the diff does not show.

Print the `Title:` line on its own line, then the body in a fenced block below it. The `Title:` line never enters the fence.

Title line:

- **Shape:** `Title: <live title> → <drafted title>` for an open PR, the live title taken from the PR `update-pr-description` read. On the no-PR path, `Title: <drafted title>`.
- **Drafted title:** follow the **First line** rule in `../../skills/commit/SKILL.md` § *Process* step 1. Take the prefix, ticket key, and capitalization from the recent merged PR titles that `gh pr list --state merged --limit 10 --json title` returns. When `gh` is missing, or that lookup fails or returns an empty list, take them from the base branch's recent non-merge commit titles. For an open PR, read `gh api 'repos/{owner}/{repo}/commits?sha=<baseRefName>&per_page=30' --jq '.[] | select(.parents | length == 1) | .commit.message | split("\n")[0]'` and use the first ten. On the no-PR path, read `git log --no-merges --oneline -10 <base>`. When that read fails too, follow the **First line** rule alone. Word the title under `../../CORE_RULES.md` § *Outside text*.
- **No arrow:** the drafted title never contains `→`, so `<live title> → <drafted title>` stays readable.

Body format:

```
Task: <primary ticket/issue link>
<other relevant links — one per line, each prefixed with its kind: Docs:, Design:, Related PR:, Dashboard:, …>
<closing lines kept from the open PR's body>

<description body>
```

- **Task line:** the primary ticket or issue link, sourced in order from a link the user gave, the open PR's current `Task:` line, an extracted link to the ticket or issue this change addresses (not one quoted from a dependency's release notes, which belongs to that dependency), the ticket link recorded in the task the draft uses, or a ticket key in the branch name (the PR's `headRefName`, or `git branch --show-current` on the no-PR path) or commit trailers. Use the current line only when its value is neither empty nor a `<…>` placeholder. Otherwise continue with the next source. Keep the current line's usable value as written, including an explicit `none`. Never fabricate a URL. With no source found, omit the line.
- **Other links:** the remaining links the user passed and the other gathered URLs that explain this change, one per line, most important first, each prefixed with a short kind label. Leave out unrelated URLs from the conversation or task files, because the header goes public with the PR. Omit when there are none.
- **Closing lines:** each closing keyword with its issue in the open PR's body, such as `Closes #12`, kept as written on its own line. Keep it whatever the diff shows, because the author chose it and the merge no longer closes the issue without it. Skip one inside an HTML comment, code, or quoted release notes, because a copy could close an unrelated issue.
- **Header:** the Task line, the other links, then the closing lines. When all are omitted, the body opens with the description and no blank line.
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
- Read closely and Compromises state facts without severity markers or an approval verdict.

Rendering:

- Open with the Overview summary after any header, without an Overview heading. Give each other section a `###` heading, nested as needed inside a repository template.
- Keep each section's one- or two-paragraph summary visible, followed by a collapsed `<details>` block. Use `<summary>Walkthrough</summary>` for Overview details.
- Read closely and Compromises use one visible bullet per item, each with its own details block. Keep each likelihood line outside that block.
- Write each paragraph and list item on one line, however long, because GitHub shows a newline inside one as a line break. Only the header's entries take a line each.
- Leave a blank line after `</summary>` so Markdown inside the block renders. Omit the `open` attribute.
- Explain the code in prose inside the corresponding details block. Quote no changed lines. Name a file only when the reader needs to open it. Include no commit permalinks or links to the PR's Files tab.
- Put a Mermaid diagram inside Overview details when it explains a changed flow or structure the prose cannot show. Omit it otherwise.
- When printing the body for copying, use an outer fence longer than any fence inside it. The outer fence is not part of the PR body.

Example:

````markdown
Task: https://acme.atlassian.net/browse/CRM-123
Docs: https://acme.notion.site/csv-export-spec

Contacts export now streams rows to the download as they become available. People exporting large accounts can start receiving the file without waiting for every contact to load into server memory.

<details><summary>Walkthrough</summary>

Read the row iterator before the response handler. The handler forwards each chunk and passes a disconnect signal back to the iterator.

The export used to load every contact with `loadAllContacts` before building the CSV. It now hands `iterContacts` to `streamCsv`, and the iterator reads contacts in batches until the abort signal fires.

The forward path carries rows; the return path stops database reads when the download closes.

```mermaid
flowchart LR
  Iterator[Row iterator] --> CSV[CSV stream] --> Browser[Download]
  Browser -->|disconnect| Abort[Abort signal]
  Abort --> Iterator
```

</details>

### Interface changes

The export helper returns a stream. Callers must forward it without collecting every row first.

<details><summary>Caller change</summary>

`contactsCsv` now takes the request's abort signal as a second argument. It returns a stream instead of the complete CSV. The caller passes `request.signal`, no longer awaits the call, and hands the returned stream to the response without collecting rows.

</details>

### Read closely

- A disconnected download must stop the row iterator. Otherwise large exports keep the database busy after the caller has left. Check that cancellation reaches the query and releases its cursor.

  <details><summary>Cancellation check</summary>

  Follow `request.signal` through `contactsCsv` to the iterator. Confirm cursor cleanup runs when streaming stops before the last row.

  </details>

### Compromises

- Streaming bounds memory use, but a failure after the first chunk leaves the caller with a partial file instead of a replacement error response.

  Possible — a database read or connection can fail during a long export.

  <details><summary>Failure after streaming starts</summary>

  The handler has already sent response headers by then. It closes the stream on failure; the caller must retry the download.

  </details>
````
