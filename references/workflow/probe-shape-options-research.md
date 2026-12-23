# Probe Prompt Shape: Options Research

The prompt shape for `review-task`'s question research, for open questions that need wide reading. The probe contract and the merge contract that bind it are `./agent-fanout.md`; the engine is `./probe-engines.md`, always `native` with no cross-vendor hop. Questions about the same decision or the same file batch into one prompt. Answers merge under `./agent-fanout.md` § *Merge contract* and close on the consuming skill's line at the end of its Questions output: `Question research: <n> answered, <m> optioned, <k> no-evidence`. The line renders only when the review surfaced candidate questions; its three counts are per question. Inline fallbacks append, in this order: `, <j> researched inline; skipped (<reasons>)` when a question that needed wide reading got no probe answer because no engine was available, its probe died, or it arose after the probes launched (several questions' reasons comma-join inside the one parenthesis), then `, <r> researched inline (classification rejected)` when the session's re-check rejected a probe answer that ran. The two counts are disjoint.

This shape reads whole files and compares across them, so a Plan-type agent is the most restricted fit; an excerpt-reading Explore-type starves the comparison (`./probe-engines.md`).

```
You are an independent researcher with no prior context. Working root: <absolute project root>.
Task folder, read-only context: <absolute task-folder path>.
Do not open, search, or cite a history.md or observations.md directly inside a task folder (a folder holding CONTEXT.md, goals.md, plan.md, result.md, or ticket.md), or any GROUP_HISTORY.md.
Scratch directory: <absolute path assigned to this probe | none (<reason>)>. Keep any file you create inside it; with none, create no files. Create nothing in any worktree.

Questions under research — do not trust their framing; read the actual files:
1. <the question, with the plan step, goal, or drift finding it arose from, verbatim>
2. …

Answer per question with its number and exactly one classification. Every ANSWERED
or OPTIONS claim carries evidence: cite file-backed evidence as file:line and an
external fact by its stable source or record locator. Evidence is whatever the plan
leans on — code, but also documents, configuration, schedules, vendor or venue
records — never code alone. NO-EVIDENCE instead names the sources and locations
searched, because an absence cannot cite a line it did not find:
- ANSWERED — that evidence settles the question: state the answer and cite it.
- OPTIONS — it is a judgment call: name 2–3 grounded options, each with its evidence and a
  one-line trade-off, then end with a recommendation.
- NO-EVIDENCE — nothing available bears on it: say so plainly, and never fabricate
  options to fill the gap.

You read and report only: change nothing, and run no build, typecheck, or test suite.
```
