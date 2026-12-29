# All eval runs

The averages and what they mean are on the [first page](./README.md). `runs.json` also holds each run's counts per pull request, host version, attempts and review time.

<!-- runs -->

| Run | Date       | Setup                                               | Kit commit | Real problems, of 342 | High or medium, of 163 | Findings valid | Findings per PR | Reviews     | Judging |
| --- | ---------- | --------------------------------------------------- | ---------- | --------------------- | ---------------------- | -------------- | --------------- | ----------- | ------- |
| 19  | 2026-12-29 | Codex, GPT-6.3 Astra at high                        | `90932897` | 143                   | 89                     | 85%            | 20              | 96M tokens  | $46     |
| 18  | 2026-12-29 | Codex, GPT-6.3 Astra at xhigh                       | `90932897` | 147                   | 90                     | 85%            | 18              | 135M tokens | $32     |
| 17  | 2026-12-29 | Codex, GPT-6.2 Sol at xhigh                         | `9d299b3d` | 132                   | 88                     | 87%            | 15              | 107M tokens | $36     |
| 16  | 2026-12-29 | Claude Code, Opus 5.6 at xhigh, `-n 3`              | `6a2a6f6e` | 165                   | 97                     | 90%            | 35              | $221        | $106    |
| 15  | 2026-12-29 | Claude Code, Opus 5.6 at xhigh                      | `6a2a6f6e` | 159                   | 99                     | 91%            | 25              | $99         | $62     |
| 14  | 2026-12-27 | Codex, GPT-6.2 Sol at xhigh, `-n 3`                 | `d46f3f0f` | 128                   | 85                     | 88%            | 19              | 249M tokens | $53     |
| 13  | 2026-12-27 | Codex, GPT-6.2 Sol at xhigh                         | `bd9d8bab` | 123                   | 84                     | 86%            | 16              | 112M tokens | $41     |
| 12  | 2026-12-27 | Codex, GPT-6.2 Sol at xhigh                         | `bd9d8bab` | 114                   | 76                     | 87%            | 14              | 100M tokens | $33     |
| 11  | 2026-12-27 | Claude Code, Opus 5.6 at xhigh                      | `bd9d8bab` | 160                   | 102                    | 91%            | 28              | $99         | $80     |
| 10  | 2026-12-27 | Codex, GPT-6.2 Sol at xhigh                         | `7f7a653b` | 128                   | 90                     | 87%            | 15              | 107M tokens | $33     |
| 9   | 2026-12-27 | Claude Code, Opus 5.6 at xhigh                      | `7f7a653b` | 161                   | 98                     | 90%            | 28              | $100        | $75     |
| 8   | 2026-12-23 | Codex, GPT-6.3 Astra at high                        | `971c9598` | 120                   | 79                     | 86%            | 17              | 62M tokens  | $51     |
| 7   | 2026-12-23 | Codex, GPT-6.2 Sol at xhigh                         | `971c9598` | 123                   | 82                     | 84%            | 16              | 92M tokens  | $38     |
| 6   | 2026-12-23 | Claude Code, Opus 5.6 at xhigh                      | `971c9598` | 159                   | 96                     | 92%            | 26              | $99         | $67     |
| 5   | 2026-12-23 | Claude Code, Opus 5.6 at high                       | `971c9598` | 150                   | 94                     | 89%            | 22              | $73         | $55     |
| 4   | 2026-12-23 | Codex, GPT-6.2 Sol at xhigh                         | `971c9598` | 124                   | 82                     | 87%            | 15              | 88M tokens  | $38     |
| 3   | 2026-12-23 | Claude Code, Opus 5.6 at xhigh                      | `971c9598` | 174                   | 105                    | 91%            | 28              | $103        | $72     |
| 2   | 2026-12-23 | Claude Code's own `/code-review`, Opus 5.6 at xhigh | none       | 111                   | 82                     | 92%            | 12              | $52         | $22     |

<!-- /runs -->

- **Findings valid** is the share of a review's findings that the judge confirms, including real problems that ReviewBench does not list.
- **Reviews** and **Judging** are the cost of all 25 reviews and their final judging at API prices. They leave out reviews that did not count and judgings that were replaced. Codex reviews are counted in tokens. Claude judges the reviews of both hosts.
- **Time:** a run took about 40 to 60 minutes to review, four pull requests at once, and 40 to 85 minutes to judge. With `-n 3` on Claude Code it took 67 and about 130 minutes.
- **Weekly limits:** with one reviewer, the reviews of a run took 3 to 6 points of Claude's weekly limit, or 5 to 11 of Codex's. With `-n 3` they took about 7 of Claude's, or 15 of Codex's. The 7 is an estimate, because run 15 was judged at the same time. Judging run 16 took 5 points. Runs 15 and 16 together took 18, with all their judging.

## What was different in a run

<!-- notes -->

- **Run 19:** used Astra at high instead of the Sol at xhigh default in `90932897`. Repeats run 8 on a newer kit and a newer Codex, and needed no second attempt.
- **Run 18:** switched from Sol to Astra and kept the xhigh effort set in `90932897`. In `simnaut/emdash` the reply lists 8 findings and links a temporary file with all 120, and only the reply is scored. So compare the number of findings without that pull request.
- **Run 17:** first run on Codex after #164. The last two reviews, `sdsykes/fastimage` and `wirechat/wirechat`, ran on `90932897` (#174), because the installed kit changed before they ended. #174 changes only `orchestrators.md`, which none of the 25 reviews opened. 4 of the 29 attempts did not count: 2 for the changed kit, and 2 were stopped by hand. Like run 10, this run wrote a finding per file for one defect in `PaulStSmith/figlet-comment-generator`, which gives it five more high or medium problems than one finding for all.
- **Run 16:** first run with `-n 3` on Claude Code. `simnaut/emdash` got 15 reviewers and 239 findings, and cost $59 of the $221. The judging of that review was stopped early and resumed by hand in the same session.
- **Run 15:** first run after #164, which changed the review rules. The kit is the merged #171. Of the other changes since #161, only small ones touch files that a review reads.
- **Run 14:** `simnaut/emdash` needed 15 reviewers at once, so the run raised Codex's limit of agents to 20. With the usual limit of 8, that review would get only 8 of them. The kit is the merged #161, which also has #159 and #160. They change no file of `review-code`, and one line of the core rules.
- **Run 13:** repeats run 12, to see whether its gap to run 10 was chance.
- **Run 12:** first run on Codex after #161. It scored 4 points lower than run 10, and 9 lower on high or medium severity. Run 13 did not show that gap.
- **Run 10:** five of its high or medium problems are one defect in six files of `PaulStSmith/figlet-comment-generator`. This run wrote a finding per file, and runs 4, 7, 12 and 13 wrote one for all.
- **Run 8:** used Astra at high instead of the Sol at xhigh default in `971c9598`. 15 of its 40 attempts did not count and used 3.1M more tokens, because reviewers thought that the kit's own files were blocked.
- **Run 7:** 7 of its 32 attempts did not count, because the model stopped before it had seen any code.
- **Run 5:** lower effort than the kit pins.
- **Run 3:** made with earlier scripts, which also chose a file for findings that name none. That is worth less than 2 points.
- **Run 2:** Claude Code's own review, started with `/code-review xhigh --max-findings default`. The kit is not involved. Made with the same scripts as run 3.

<!-- /notes -->

Run 1 used the kit's own planted bugs instead of ReviewBench. Both kit reviews caught every bug, so it could not show an improvement and is not listed.
