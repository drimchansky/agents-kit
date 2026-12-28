# How good are the kit's reviews?

Each setup runs `/review-code`, unless its row says otherwise, on the same 25 pull requests of [ReviewBench](https://github.com/review-bench/ReviewBench), which hold 342 known real problems. 163 of them are of high or medium severity. The table shows what share each setup finds, best first on each host. Where a setup ran more than once, it gives the average, with the lowest and highest run in brackets.

<!-- setups -->

| Setup                                               | Kit               | Reviewers | Real problems found | High or medium | Cost per PR | Runs   |
| --------------------------------------------------- | ----------------- | --------- | ------------------- | -------------- | ----------- | ------ |
| Claude Code, Opus 5.6 at xhigh                      | #118              | 1         | 49% (46 to 51)      | 62% (59 to 64) | $4.05       | 3, 6   |
| Claude Code, Opus 5.6 at xhigh                      | #157              | 1         | 47%                 | 60%            | $3.99       | 9      |
| Claude Code, Opus 5.6 at xhigh                      | #161 before merge | 1         | 47%                 | 63%            | $3.94       | 11     |
| Claude Code, Opus 5.6 at high                       | #118              | 1         | 44%                 | 58%            | $2.94       | 5      |
| Claude Code's own `/code-review`, Opus 5.6 at xhigh | none              |           | 32%                 | 50%            | $2.07       | 2      |
| Codex, GPT-6.2 Sol at xhigh                         | #157              | 1         | 37%                 | 55%            | 4.3M tokens | 10     |
| Codex, GPT-6.2 Sol at xhigh                         | #161              | 3         | 37%                 | 52%            | 9.9M tokens | 14     |
| Codex, GPT-6.2 Sol at xhigh                         | #118              | 1         | 36%                 | 50%            | 3.6M tokens | 4, 7   |
| Codex, GPT-6.3 Astra at high                        | #118              | 1         | 35%                 | 48%            | 2.5M tokens | 8      |
| Codex, GPT-6.2 Sol at xhigh                         | #161 before merge | 1         | 35% (33 to 36)      | 49% (47 to 52) | 4.2M tokens | 12, 13 |

<!-- /setups -->

**Kit** names the last pull request merged into that version of the kit, and **Reviewers** the value of `-n`. #161 before merge is that pull request's own branch, without #159 and #160. For the results of each run, see [`runs.md`](./runs.md). To make another run, follow [`repeat.md`](./repeat.md).

## What the numbers say

- **Best setup:** `/review-code` with Opus 5.6 on Claude Code. It finds about 12 points more of the real problems than GPT-6.2 Sol on Codex, and about 15 more than Claude Code's own `/code-review`. Both gaps are larger than chance. It costs about twice as much as `/code-review`.
- **Did the last change help?** #161 made the kit load less text, and no loss in quality shows. On Claude Code the score is level with #157. On Codex it is 3 points lower, and 6 on high or medium severity. Both can be chance, and half of the 6 points come from one pull request (run 10 in [`runs.md`](./runs.md)).
- **Do three reviewers find more?** Not clearly. On Codex, `-n 3` scored 3 points higher than one reviewer, which can be chance, and used 2.4 times the tokens. `-n 3` has no run on Claude Code yet.
- **Cheaper options:** Opus at high effort costs a quarter less than at xhigh and scored 5 points lower, which can be chance. On Codex, GPT-6.3 Astra at high scored like Sol at xhigh with a third fewer tokens.

## How far to trust a gap

**A gap below 7 points says nothing.** The same setup does not score the same twice. Two runs of one setup differed by up to 4.4 points in real problems found and up to 5.5 in high or medium severity.

A larger gap can still be chance. Run 12 scored 9 points lower than run 10 on high or medium severity, and a second run of the same setup did not show that gap. So repeat a run when its gap would change a decision, and only then.

To compare any two setups, name their runs. This also tells whether the gap is larger than chance:

```sh
node evals/log.ts compare 12,13 10
```
