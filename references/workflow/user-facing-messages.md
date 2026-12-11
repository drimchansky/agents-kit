# User-Facing Messages: Handoff

A skill whose Output closes with a Handoff renders it under § *Blocks*. The skill's Output names what fills each slot.

## Blocks

- **Handoff.** Chat only: the last element of the final response that renders the skill's Output, whatever ended the run. A response that only asks a question, requests approval, refuses, or reports an error renders no Output and carries none. A question dialog under `./asking-questions.md` is a tool call inside the run, not a separate response. The closing dialog asks the run's closing question list under its § *Closing questions*. Print the Output body, its question list included, before the closing dialog. Compose the Handoff after its answers arrive and keep it the last element of the final response. When the host rejects the closing dialog and ends the turn, open the run's next response with its Handoff. That Handoff lists the asked closing questions as declined under Awaiting you. Print the question list once; the Handoff carries only what the closing dialog left open. The skill's Output reports the answers to a dialog asked earlier in the run. A `**Handoff**` lead line opens it, then one `- **<Slot>:**` item per non-empty slot, in the order Done, Know, Awaiting you, Next. Omit an empty slot. The skill names what fills each slot. A skill that another skill runs as a step prints no block; the run the user invoked composes one for the whole run, a composite's pipeline included (`./skill-conventions.md` § *Adding a behavior*). A Handoff that names `/squash-push` or `/rebase` tells the user to start it in a fresh session: `/clear` on Claude Code, `/new` on Codex. Resume a rebase paused in this session here.
    - **Done:** at most three bullets. Each names an outcome of the run and points at the body section holding its detail, repeating none of its entries.
    - **Know:** only items that change the user's next action. Draw them from what was verified versus not run, surprises and risks, and where the work sits: branch, uncommitted changes, PR, the task's handoff token. After the closing dialog, say for each of its answers whether it was written to a file, naming the file, or remains only in the conversation. A skill with a write surface applies an answer under its own write rules before composing the Handoff. A skill that writes no file leaves the answer in the conversation.
    - **Awaiting you:** decisions that block further work, kept apart from optional next steps. Where the body carries an Awaiting decision bucket, point at it and repeat none of its options. After the closing dialog, keep each question the Output lists as awaiting the user unless the dialog answered it. Point at those questions' entries rather than the whole bucket.
    - **Next:** two or more alternative routes render as nested options lettered A, B, C. Each option gives its pros and cons; exactly one carries `(recommended: <reason>)`. A single route collapses to one line; invent no alternative (`./asking-questions.md`). Steps that all apply, or that follow in order, are not alternatives: list them plainly ahead of any lettered options, each with its own command in backticks.
        - **The proposal line** sits directly above a closing skill command that accepts a confirmed proposal. Compose its question from the target skill's `SKILL.md` authorization provisions and proposal gate, including required sweep scope. Name the skill, its arguments, and all sanctioned writes, Git mutations included. Close with the confirmation word under `./skill-conventions.md` § *The invocation gate*. Where the closing command follows plain steps, the proposal names those steps as its condition. A confirmation given before they are done asks about them instead of launching. A confirmation opens the run through that section's second door; the agent then starts the skill itself with those arguments, through the skill tool on Claude Code or by reading its `SKILL.md` as implicit invocation does on Codex. For a manual-only skill, omit the proposal and show the command for the user to invoke in their host. A closing line that is not a skill command, such as a shell command, a push request, or a request form, carries no proposal line; the owning skill's own gate governs it.
        - **The closing command** is the command that applies the selected, recommended, or sole route, after any plain steps. It sits on the slot's last line, in backticks, for a cold reader. A single route keeps the command and any applicable proposal below its one line. A task-bound command carries the handoff token `./task-layout.md` § *One task, one flat folder* fixes. Where its skill resolves the session's task (`./task-layout.md` § *Discovery rules for skills*), the command prints bare and that handoff token goes in Know; the bare command relies on the token, which a cold reader appends. A command addressing another task keeps its token.

Example, closing an implementation run:

```markdown
**Handoff**
- **Done:**
    - CSV export streams rows from the cursor (see Changes).
    - A regression test covers a 50k-row tenant (see Verification).
- **Know:** Unit suite green; the e2e suite was not run. Changes sit uncommitted on `feat/csv-export`.
- **Next:**
    - Stage the change: `git add -p`.
    - Commit it: `/commit`.
    - A. Review the branch before pushing (recommended: the change touches the download flow, and the review traces its callers): `/review-code`. Pros: catches a defect before it lands. Cons: about fifteen minutes.
    - B. Push right after the commit: `git push`. Pros: the work lands now. Cons: a defect found later needs a follow-up commit.
    - Once committed, review `feat/csv-export` against `main` with `review-code`? It saves evidence under `~/.local/state/agents-kit/review-evidence/` and may build and start the app in a disposable checkout. It posts nothing. Say go.
    - `/review-code`
```
