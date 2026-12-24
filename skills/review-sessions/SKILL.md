---
name: review-sessions
description: Use when asked to review recent Claude and Codex sessions for improvements to the kit, agent habits or the way the user works. Subagents read every conversation of a period. Writes one HTML report and shows a short summary. Can add GitHub review misses after a yes. Applies nothing.
argument-hint: '[<N>d | <start date> | <start>..<end> — default: since the last run, or 7 days]'
---

## Core Rules

1. Apply the working repository's `AGENTS.md` and `CLAUDE.md`, reading any not already in context.

**Model invocation:** requires a confirmed proposal (`./references/workflow/skill-conventions.md` § *The invocation gate*).

Turn every Claude and Codex conversation of a period into a short, ranked list of improvements. Scouts read all of them through plain views, then deep readers check the ones scouts marked. Run without a domain pack and without another skill.

The run writes one report page and two last-run markers under `~/.local/state/agents-kit/`, and removes its scratch directories. Edit no kit, memory, rule or task file. A finding names its change, and the user decides.

Every transcript the run reads goes to the vendor of the host that runs it. That vendor therefore also receives the other host's conversations. Launch only the host's native subagents (`./references/workflow/probe-engines.md`), never a cross-vendor probe.

## Setup

1. **Period.** Take it from the argument:
    - `<N>d`: the last N times 24 hours.
    - `<start>`, a date: from that day to now.
    - `<start>..<end>`, two dates: both days included.

    Without an argument, start at the instant in `~/.local/state/agents-kit/.review-sessions-last-run`. When that file is absent, invalid or names a future instant, use `7d`. For any other argument, ask what period is meant.

    Print the period and where it came from before anything is read, such as `Period: since 2026-12-16 18:40, where the last run ended`. Name the readers on the next line, such as `Readers: Claude agents, for the Claude and the Codex conversations`.
2. **Proposal.** A model-invoked run asks here and waits, before the helper starts. Name the sweep: every Claude and Codex conversation of that period, in every project, read by native subagents, one per 400 KB of view plus up to 20 deep readers. Say that this host's vendor also receives the other host's conversations. Name every write: the report page `~/.local/state/agents-kit/session-findings-<date>.html` and the marker `.review-sessions-last-run` beside it. Say that GitHub reads and the marker `.review-misses-last-run` wait for their own question. A typed run has passed this gate.
3. **Run directory.** Make one private directory with `mktemp -d "<shared scratch root>/review-sessions-XXXXXX"` (`./references/workflow/agent-scratch.md` § *Assignment*). It holds unredacted transcript text. Remove it by its exact path on every exit, including a declined estimate and a failure. Stop any agent that still reads from it first.
4. **Index.** Resolve `<kit-root>` per `./references/workflow/task-store.md` § *Resolving `<kit-root>`*. Without it or Node, say so and stop. Contract: `./references/scripts/session-view.md`. Run the helper without `--out` first, so no transcript text lies on disk while a question waits:

    ```
    node <kit-root>/scripts/session-view.ts --since <start> --until <end> ~/.claude/projects ~/.codex/sessions ~/.codex/archived_sessions > <run-directory>/index.json
    ```

    Leave out `--until` unless the argument named an end. On a non-zero exit, report the reason and stop. Read `index.json` down to `conversations`, and look up single conversations by ID later.
5. **Estimate.** Print `Estimate: <n> conversations (<k> scripted), <b> scout runs, up to 20 deep reads`, with both counts from `totals` and one scout run per entry in `batches`. Above 50 scout runs, ask whether to go on or to take a shorter period, and wait. At 50 or fewer, continue.

    For a shorter period, print its line as in step 1 and repeat step 4. When the new period starts after the recorded instant, say that the last-run marker will stay where it is.
6. **GitHub question.** On every run, typed or model-invoked, ask one yes or no question of its own, before any scout starts and before any `gh` call. Neither the proposal nor the estimate answers it. Name the searches for PRs the authenticated login reviewed or authored, in every repository that login can read. Name the reads of those PRs, the window start from § *Review misses*, and the write of `.review-misses-last-run`.
7. **Views.** After the last answer, run the command of step 4 again with `--out <run-directory>`. Set `--since` and `--until` to the exact `since` and `until` of the index. This run writes the views and replaces the index. On a non-zero exit, stop as in step 4. Use only the new index from here on, because a log can move between the two runs.

With no conversation in the period, skip step 7 and both passes, and go to § *Review misses*.

## Scouts

Launch one scout per batch with the prompt in `./references/workflow/probe-shape-session-review.md` § *Scout prompt*. Give it the absolute paths of that batch's views, at most 400 KB together. The helper already splits a larger view into parts that each fit a batch. Start as many scouts at once as the host allows, then the rest as places free up. Wait under `./references/workflow/delegated-waiting.md` § *How to wait*.

Take each return through `./references/workflow/probe-shape-session-review.md` § *Intake*. Relaunch once for views a scout left unread or never returned. A conversation is scouted when the last return for each of its views says `mark` or `clear`, and not `unread`. Name each conversation that is not, with its transcript paths.

## Deep reads

Combine the marks of one conversation, parts included, and launch one deep reader per marked conversation with the prompt in `./references/workflow/probe-shape-session-review.md` § *Deep-read prompt*. Take its member paths from its line in `index.json`. The cap is 20 readers per run.

When more than 20 are marked, take turns across the lenses in the order `kit`, `workflow`, `mistake`, `cost`, `other`. On its turn, a lens gives its unread conversation with the worst level, `high` before `medium` before `low`. On one level, a typed conversation goes before a scripted one, because the user took part in it. After that, the one with more marks goes first. One read covers all marks of a conversation. A lens with none left is passed over.

Take each return through the intake rules cited above. Relaunch once for a reader that died or left a mark unanswered. List every marked conversation beyond the cap as unread, with its scout marks. Do the same when no reader returned. When a mark stays unanswered, list its conversation there with that mark and leave it out of `deepRead`.

## Review misses

**Window.** Start at the instant in `~/.local/state/agents-kit/.review-misses-last-run`. When that file is absent, invalid or names a future instant, start 30 days before the current UTC time. Record the start and where it came from. The session period does not change this window.

**After a no,** run no helper. Report `skipped (declined)`, leave the marker as it is, and complete the rest of the report.

**After a yes,** run the helper with a limit of ten minutes, while the scouts work. At the limit, stop only this helper and its children. Contract: `./references/scripts/review-misses.md`.

```
node <kit-root>/scripts/review-misses.ts --since <window-start> > <run-directory>/review-misses.json
```

When the helper fails, times out or returns no valid report, report `skipped` with the reason from its error, such as an unauthenticated `gh`. Leave review and comment text out of that reason. A report with `complete: false` is partial: its totals are provisional, and the page lists what its `diagnostics` say was missed.

## Output

1. **Repeats.** Find the previous report: among `session-findings-*` files under `~/.local/state/agents-kit/` with a date before today's in their name, take the latest date, and on it the file written last. Read an earlier Markdown report directly. A page's data is one long line, so save it and print only what the comparison needs:

    ```
    node <kit-root>/scripts/session-report.ts data <page> > <run-directory>/previous.json
    node -p 'JSON.parse(fs.readFileSync(process.argv[1], "utf8")).findings.map((finding) => `${finding.behavior} | ${finding.cause}`).join("\n")' <run-directory>/previous.json
    ```

    A finding repeats one of its findings when both the behavior and the cause match, whatever the wording. The same tool or lens alone is no match. Give a repeat that report's date.
2. **Redaction check.** Check every text that came from a transcript, marks, sentences and paths included. Replace credentials, secrets, tokens, personal data, proprietary payloads and sensitive path parts with `[redacted]`, or paraphrase. Write neither the findings file nor the page until every excerpt passes.
3. **Findings file and page.** Write `<run-directory>/findings.json` in the form `./references/scripts/session-report.md` § *Findings file* gives. Put unscouted and unread conversations, uncertain points and the index's limits in their fields. Limits are unreadable, unrecognized and unidentified paths, compressed logs, unknown record types, malformed and undated records, and transcripts without token counts. A missing log directory is a limit too, because that host's conversations are absent. The helper names it on stderr. A missing `archived_sessions` alone is normal.

    ```
    node <kit-root>/scripts/session-report.ts render <run-directory>/findings.json --dir ~/.local/state/agents-kit [--review-misses <run-directory>/review-misses.json]
    ```

    Pass the review-miss report when the helper returned a valid one. The page then shows its three totals, the date-based estimate, one line per PR with its `at-reviewed-head` threads, and the caveats. Otherwise set `reviewMisses.skipped` to the reason, such as `declined`.

    It ranks findings within each lens by level, then by how many conversations show them. A later page on one date gets the time in its name, and the earlier page stays. On exit 1, correct the findings file and render again. If no page can be written, give the findings in chat and say why.
4. **Open.** Open the page with the system's default opener: `open` on macOS, `xdg-open` on Linux, `start` on Windows. If that fails, print the path alone and go on.
5. **Last-run markers.** Write the index's exact `until` as the only line of `~/.local/state/agents-kit/.review-sessions-last-run`, through a temporary file beside it and a rename. Write it only when all of these hold, so no day goes unread:
    - The page was written and every conversation was scouted.
    - The index names no unreadable path or directory.
    - The period starts at or before the recorded instant and ends after it. With none recorded, or an invalid or future one, use the instant 7 days before the helper's start.

    Otherwise leave the file as it is, and say why.

    Write the review-miss report's exact `until` to `.review-misses-last-run` in the same way, only when that report has `complete: true` and the page shows it. Leave that file as it is after a no, a failure or a partial report.
6. **Clean up.** Remove the run directory and any assigned scratch directory.
7. **Chat summary.** Keep the full report in the page. Print:
    - The period and where it came from.
    - The counts: conversations, scripted, scouted, marked under each lens, fully checked, and marked but not fully checked.
    - What the deep reads dismissed: the number of scout marks for each reason, and each dropped finding with the check it failed.
    - The three review-miss totals with their window, marked provisional when partial, or `skipped` with the reason.
    - The top three findings of each lens in page order, one line each: level, behavior, next step, and the date when it repeats. Say `none` for an empty lens.
    - The page's absolute path, and whether each last-run marker moved.

Close with a Handoff (`./references/workflow/user-facing-messages.md` § *Blocks*):

- **Done:** the period reviewed and the report page.
- **Know:** conversations nobody read, other limits on coverage, a skipped or partial review-miss report, and a marker that stayed where it was. Say that nothing was applied.
- **Next:** `/prepare-ticket` for kit friction worth fixing, naming the finding. The user picks what to file. Other findings carry their own next step in the page and need no route.
