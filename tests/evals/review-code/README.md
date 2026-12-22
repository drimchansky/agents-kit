# Review-code evals

This folder measures what a code review catches. It holds four cases over one demo app, Stockroom. Each case is one change to review. Three cases carry planted defects, and one is clean.

Every case has a registry of known findings. Each entry names a file and line, says what is wrong, and carries a verdict: `must-catch` or `noise`. An entry is `planted` when the case's author put the defect there. It is `harvested` when an earlier review found it and the kit's maintainer gave it a verdict.

A run builds a case as a fresh Git repository and starts one headless review session in it. A judge model then matches the saved reply to the registry. The report gives catch rates, noise counts, and the cost per run.

The kit's maintainer scores the kit's own `review-code` skill this way. That procedure is [Opt-in live review evals](../../../references/maintenance/tests.md#opt-in-live-review-evals). The helper's whole contract is [`scripts/review-eval.ts`](../../../references/maintenance/scripts.md#scriptsreview-evalts).

## Score your own review skill

You can score a review skill of your own on the same cases, with the same judge and registry. You pass a launcher file of yours to each command. No file in the checkout changes.

### Before you start

You need:

- A clone of this repository and a current Node. [`AGENTS.md`](../../../AGENTS.md#the-ts-sources-are-unchecked-by-design) names the oldest version that works. Nothing is installed.
- Git on your `PATH`.
- The agent CLI that runs your skill, logged in. It must run one session from a command line without questions, and print its events as JSON lines.
- Claude Code, logged in, with access to its current Opus model. The judge runs there for every skill, on the `opus` alias, so Claude Code picks the version.
- A results folder outside the checkout.

Every run and every judge call is a real model call on your own account. Nothing runs until you start it.

### Write a launcher file

A launcher file tells `run` how to start one review session and where its reply is. Keep the file outside the checkout. This example scores a Claude Code skill named `my-review`:

```json
{
  "launchers": {
    "my-review": {
      "class": "plain",
      "command": "claude",
      "args": [
        "-p",
        "{prompt}",
        "--output-format",
        "stream-json",
        "--verbose",
        "--model",
        "claude-opus-5-5",
        "--effort",
        "high",
        "--permission-mode",
        "dontAsk",
        "--allowedTools",
        "Read,Grep,Glob,Bash,Agent"
      ],
      "prompt": "/my-review Review the commits on this branch that main does not have.",
      "version": ["--version"],
      "timeoutSeconds": 3600,
      "reply": [{ "type": "result" }, "result"],
      "usage": {
        "costUsd": [{ "type": "result" }, "total_cost_usd"],
        "tokens": [{ "type": "result" }, "usage"]
      },
      "skill": [".claude/skills/my-review"],
      "grades": {
        "counted": ["blocker", "must fix"],
        "lower": ["nit", "optional"]
      },
      "hide": ["/my-review", "my-review", "Claude Code", "Claude", "claude-opus-5-5", "Opus 5.5"]
    }
  }
}
```

The launcher id, here `my-review`, uses lowercase letters, digits, and hyphens. It must differ from every id in this folder's `launchers.json`.

| Field | What it holds |
| --- | --- |
| `class` | `plain`, the class for a skill outside the kit. |
| `command`, `args` | The CLI and its arguments. The element `{prompt}` receives the prompt. Without that element the prompt goes to stdin. Model, effort, and permissions are flags of your CLI here. |
| `prompt` | The text that asks your skill for the review. The session starts inside the case repository, on branch `change`, and the base branch is `main`. |
| `version` | The arguments that make the CLI print its version. |
| `timeoutSeconds` | The limit for one session. A session that runs longer is stopped and counts as failed. |
| `reply` | A selector for the final reply in the session's output. |
| `usage` | Selectors for what a run used. `costUsd` gives the cost column and `tokens` the token column. Leave out what your CLI does not print; the report then shows `not recorded`. |
| `skill` | Optional. The files and folders of your skill, as paths under your home folder. |
| `grades` | Optional. Your skill's own grade words. |
| `hide` | Optional. Names to take out of the reply before the judge reads it. |

**Permissions.** The example allows `Bash` without limits and sets no sandbox, as the kit's own Claude Code entries do. A review picks its own commands, so no fixed list covers them. Each session then runs any command it chooses, unattended, with your account, your network access, and your home folder. Where that is too much, scope the tools or turn on your CLI's sandbox in `args`. Then try one case first, to see that nothing the review needs is blocked.

**Selectors.** `run` reads the session's stdout as JSON lines. A selector is a list of steps over those events. A string step takes that key. An object step keeps the events whose keys equal its values. So `[{ "type": "result" }, "result"]` takes the `result` key of the event whose `type` is `result`.

**`skill`.** `run` reads the listed files into one digest and saves it with each run. The report shows it as the skill version. `run` refuses to add runs to a results folder whose saved runs used another digest. It also stops when the files change while it runs. To score a changed skill, use a new results folder or a new launcher id. Without `skill`, the report shows `not declared`.

**`grades`.** The kit counts a finding that a review grades Critical or Major. A finding below that is neither a catch nor noise. If your skill uses other words, list them. `counted` holds the words for findings that must be fixed. `lower` holds the words below that. A review that grades nothing has every finding counted.

**`hide`.** The judge should not know which skill it grades. List the skill's name, its agent, and its model as they appear in replies. Each is replaced by `<name>`, in any letter case. This hides names only. It does not hide how a reply is laid out.

**`reviews`.** Optional, and only for a file with several entries that run one skill, such as one entry per effort level. Beside `launchers`, add `"reviews": { "my-review": ["my-review", "my-review-deep"] }` with a name of your choice and those entries' ids. The report then treats a harvested entry that any of them reported as that review's own. An entry in no group stands alone.

### Run, judge, and report

Run these from the checkout's root. Pass the same launcher file to all three.

```
node scripts/review-eval.ts run <results> --launchers <file> --launcher my-review --runs 3 --extra 2
node scripts/review-eval.ts judge <results> --launchers <file> --passes 2
node scripts/review-eval.ts report <results> --launchers <file>
```

- `run` reviews every case three times, one session at a time. `--extra 2` allows two more attempts per case when a session fails. Each attempt builds its case in a new folder under the system temp folder.
- `judge` grades every saved reply twice. The second pass shows how far two readings of one reply agree.
- `report` prints the report as Markdown. With `--json` it prints the same numbers as one JSON object.

Try one case first, since a first launcher file rarely works at once:

```
node scripts/review-eval.ts run <results> --launchers <file> --launcher my-review --case queries-inputs-3
```

`run` on the same results folder performs only the missing runs, so a suite you cancel continues where it stopped. A suite that stops on an error or is killed counts none of the runs that command made. Raise `--extra` to replace them. A changed launcher entry starts its runs afresh. So does a case whose code changed, for example after you update your clone: `run` reviews it again, and `report` lists its older runs as not counted. Without `--launchers`, `judge` and `report` do not know your launcher and list its runs as not counted.

`run` refuses a temp folder whose path names a case, your launcher, or your CLI, or holds a word that starts with case, run, host, eval, or review. Such a path would tell the reviewer where it is. Set `TMPDIR` to a neutral folder then.

### What a run costs

One run costs what one review of that case costs on your agent. The four diffs change 376 to 5,654 lines. As a guide, in December 2026 Claude Code's built-in review on Opus 5.5 cost $1.43 to $3.53 a run, depending on the case, and $29.35 for three runs of every case. A run took 4 to 12 minutes. One judge call cost about $0.04, so two passes over twelve runs cost about $1.

### Read the report

The report opens with a summary, so you can compare the reviews before you read a table. The numbers in this example are invented.

```text
Review eval · 3 cases · kit 0a1b2c3d

Planted bugs (12 known): kit-on-codex and kit-on-claude-code caught all in every run;
my-review missed 2, in 3 of 9 runs.

Other real bugs caught (5 known)                   noise/run  cost/run  runs  model            effort
 1  kit-on-codex        ████████████░░░░░░░░  60%        1.2       n/a     9  gpt-6.2-sol      xhigh
 2  my-review *         ████████░░░░░░░░░░░░  40%        0.3     $1.80     9  claude-opus-5-5  high
 3  kit-on-claude-code  ████░░░░░░░░░░░░░░░░  20%        0.0     $4.10     9  claude-opus-5-5  xhigh
 * a review skill from outside the kit
Launchers read: codex-kit, my-review, claude-kit.

Caveat: a review has a head start on bugs it supplied at harvest.
Supplied: kit-on-codex 3 of 5, my-review 0 of 5, kit-on-claude-code 1 of 5.
Caught of the bugs other reviews supplied: kit-on-codex 17%, my-review 40%, kit-on-claude-code 11%.
```

A review is one launcher, or the launchers that a `reviews` group joins. Each row reads one launcher: the review's launcher with the most judged runs.

| Part | Meaning |
| --- | --- |
| Title | The number of cases with a judged run, and the kit commit the runs were made on. |
| Planted bugs | The planted must-catch entries of those cases. The sentence names the reviews that reported all of them in every run. For each other review it gives the entries a run missed and the runs with a miss. It says `tie` when every review reported all. |
| Other real bugs caught | The harvested must-catch entries: defects an earlier review found and the kit's maintainer confirmed. The bar and the percentage give the review's harvested catch rate, and the rows stand in that order. |
| `noise/run` | The mean number of `noise` entries a run reported, over the runs on cases that hold one. |
| `cost/run` | The mean cost in USD over the runs that record one. |
| `runs` | The judged runs the row reads. |
| `model`, `effort` | The models and efforts the row's runs reviewed with. A kit row gives what its reviewer sessions recorded. Your row gives the `--model` and `--effort` values in your launcher's `args`, or a `model_reasoning_effort` setting there. With a `models` selector under `usage`, as this folder's Claude Code entries have, it names the models the session used instead. |
| `*` | The review is a skill from outside the kit, such as yours. |
| Launchers read | The launcher behind each row, in row order. |
| Caveat | How many harvested entries each review supplied, and its catch rate over the entries other reviews supplied. A review catches its own entries more easily, so read the bar beside these two lines. |

`n/a` means there is nothing to count, or that no run names a model or an effort. A line that starts `Not every case` names a review without a judged run on a case another row covers. Its rates then cover fewer entries.

The tables below the summary give each launcher's numbers. Your launcher's row is in the table *Skills from outside the kit*. The kit's own launchers have their table above it.

| Number | Meaning |
| --- | --- |
| Skill version | The first 12 characters of the digest of your skill's files. More than one is marked as mixed. |
| Judged runs | The completed runs that have a current first judgment. Only these are scored. |
| Planted catch rate | Over every pair of a judged run and a planted must-catch entry of its case: the share the run reported at a counting grade. |
| Planted, any grade | The same pairs as the planted catch rate, also counting a run that mentions the entry at a lower grade. |
| Harvested catch rate | The same share over harvested must-catch entries. |
| Harvested, any grade | The same pairs as the harvested catch rate, also counting a lower-grade mention. |
| Harvested, other reviews' entries | The harvested catch rate without the entries your own review reported when they were harvested. If it reported none of them, both rates are equal. |
| Mean cost, mean tokens | The mean over the runs that record a value. |

An any-grade share above its catch rate means your skill saw those defects and graded them below the counting grade. Equal values mean it missed the rest.

Below the tables, each launcher has three sections:

- **Cases** gives both catch rates per case. It also gives the lowest and highest planted catch rate and noise count among that case's runs.
- **Entries** gives, for each registry entry, the share of runs that reported it. A second count gives the runs that mention it at a lower grade. That count separates a defect your skill saw and graded low from one it missed. A last column says whether your review supplied a harvested entry.
- **Runs** gives each run's catch rates, cost, and noise count. The noise count is the number of `noise` entries the run reported. A case whose registry holds no `noise` entry has no noise count.

The report ends with four lists:

- **Pass agreement** is the share of entry verdicts on which a later judge pass agrees with the first. The kit's maintainer reads no score below 95%.
- **Awaiting judge** lists the runs without a current judgment. They are in no score until `judge` runs again.
- **Not counted or failed** lists the attempts that did not complete or do not count, with the reason.
- **Unmatched findings** lists what your skill reported that no registry entry describes.

A rate or a count shown as not available has nothing to count. The clean case has no planted entry and no `noise` entry, so its planted catch rate and its noise count are not available. What a review reports there appears under *Unmatched findings*.

### What a score does not show

- **The registry is public.** The cases and their entries are in this repository. A skill tuned to them scores higher here and reviews no better elsewhere. A score says how a skill did on these four cases.
- **A finding outside the registry is not scored.** It stays under *Unmatched findings* until the kit's maintainer checks it on the case and gives it a verdict. Until then it adds nothing to your noise count, and a real defect only your skill found adds nothing to a catch rate. The harvested entries so far come from the kit's own reviews and from Claude Code's built-in review.
- **Personal settings load into every run.** Your own instructions, memory, plugins, and other skills are part of each session. Compare scores only between runs made on one machine with one setup.
- **The sample is small.** Three runs per case leave room for chance. Read the lowest and highest values per case before you read a difference between two skills.
- **The judge is a model.** It can match a finding to the wrong entry or miss a match. Pass agreement shows how stable its reading is, not whether it is right. Its version moves when Claude Code moves the `opus` alias. The report's header names each version that judged and marks a mix. Compare scores only when one version judged them.
