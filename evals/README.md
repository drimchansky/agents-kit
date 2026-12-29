# How good are the kit's reviews?

Each setup runs `/review-code`, unless its row says otherwise, on the same 25 pull requests of [ReviewBench](https://github.com/review-bench/ReviewBench), which hold 342 known real problems. 163 of them are of high or medium severity. The table shows what share each setup finds, best first on each host. Where a setup ran more than once, it gives the average, with the lowest and highest run in brackets.

<!-- setups -->

| Setup                                               | Kit               | Reviewers | Real problems found | High or medium | Cost per PR | Runs   |
| --------------------------------------------------- | ----------------- | --------- | ------------------- | -------------- | ----------- | ------ |
| Claude Code, Opus 5.6 at xhigh                      | #118              | 1         | 49% (46 to 51)      | 62% (59 to 64) | $4.05       | 3, 6   |
| Claude Code, Opus 5.6 at xhigh                      | #171              | 3         | 48%                 | 60%            | $8.83       | 16     |
| Claude Code, Opus 5.6 at xhigh                      | #157              | 1         | 47%                 | 60%            | $3.99       | 9      |
| Claude Code, Opus 5.6 at xhigh                      | #161 before merge | 1         | 47%                 | 63%            | $3.94       | 11     |
| Claude Code, Opus 5.6 at xhigh                      | #171              | 1         | 46%                 | 61%            | $3.96       | 15     |
| Claude Code, Opus 5.6 at high                       | #118              | 1         | 44%                 | 58%            | $2.94       | 5      |
| Claude Code's own `/code-review`, Opus 5.6 at xhigh | none              |           | 32%                 | 50%            | $2.07       | 2      |
| Codex, GPT-6.3 Astra at xhigh                       | #174              | 1         | 43%                 | 55%            | 5.4M tokens | 18     |
| Codex, GPT-6.3 Astra at high                        | #174              | 1         | 42%                 | 55%            | 3.8M tokens | 19     |
| Codex, GPT-6.2 Sol at xhigh                         | #172              | 1         | 39%                 | 54%            | 4.3M tokens | 17     |
| Codex, GPT-6.2 Sol at xhigh                         | #157              | 1         | 37%                 | 55%            | 4.3M tokens | 10     |
| Codex, GPT-6.2 Sol at xhigh                         | #161              | 3         | 37%                 | 52%            | 9.9M tokens | 14     |
| Codex, GPT-6.2 Sol at xhigh                         | #118              | 1         | 36%                 | 50%            | 3.6M tokens | 4, 7   |
| Codex, GPT-6.3 Astra at high                        | #118              | 1         | 35%                 | 48%            | 2.5M tokens | 8      |
| Codex, GPT-6.2 Sol at xhigh                         | #161 before merge | 1         | 35% (33 to 36)      | 49% (47 to 52) | 4.2M tokens | 12, 13 |

<!-- /setups -->

**Kit** names the last pull request merged into that version of the kit, and **Reviewers** the value of `-n`. #161 before merge is that pull request's own branch, without #159 and #160. For the results of each run, see [`runs.md`](./runs.md). To make another run, follow [`repeat.md`](./repeat.md).

## What the numbers say

- **Best setup:** `/review-code` with Opus 5.6 on Claude Code. It finds about 11 points more of the real problems than GPT-6.2 Sol on Codex, and about 15 more than Claude Code's own `/code-review`. Both gaps are larger than chance. It is 5 to 6 points ahead of the newest runs with GPT-6.3 Astra on Codex, which can be chance. With one reviewer, it costs about twice as much as `/code-review`.
- **Did the last change help?** Not shown. #164 was meant to cut wrong findings, but the share of valid findings stays at 91% on Claude Code and at 87% on Codex. No loss shows either. On Claude Code, run 15 found about as many real problems as before with 25 findings per pull request, against 26 to 28 in the four earlier runs of the same model and effort. One run is thin evidence for fewer findings, and Codex shows no such drop. There, run 17 scored 3 points higher than runs 10, 12 and 13, which can be chance.
- **Do three reviewers find more?** Not clearly more of the 342 known problems, on either host. On Claude Code, `-n 3` scored 2 points higher than one reviewer and 1 point lower on high or medium severity, for 2.2 times the cost. On Codex it scored 3 points higher, for 2.4 times the tokens. These gaps can be chance. Valid findings, which include repeats and real problems outside the 342, did increase. On Claude Code there were 40% more than with one reviewer on the same kit, half of the increase in one pull request. On Codex there were 27% more.
- **Which model on Codex?** The Codex reviewer defaults to GPT-6.3 Astra at high. Compared with GPT-6.2 Sol at xhigh (run 17), Astra scored 3 points higher at high (run 19) and 4 points higher at xhigh (run 18). Scores on high or medium severity were about the same. These gaps can be chance. At high effort, the judge confirmed 28% more findings than with Sol, most of the extra ones of low severity, and rejected 3 per pull request instead of 2. Astra at xhigh took 40% more tokens than at high and did not score clearly higher.
- **Cheaper options:** Opus at high effort costs a quarter less than at xhigh and scored 5 points lower, which can be chance. On Codex, Astra at high took 10% fewer tokens and a quarter less time than Sol at xhigh, but about the same share of the weekly limit.

## How far to trust a gap

**A gap below 7 points says nothing.** The same setup does not score the same twice. Two runs of one setup differed by up to 4.4 points in real problems found and up to 5.5 in high or medium severity.

A larger gap can still be chance. Run 12 scored 9 points lower than run 10 on high or medium severity, and a second run of the same setup did not show that gap. So repeat a run when its gap would change a decision, and only then.

To compare any two setups, name their runs. This also tells whether the gap is larger than chance:

```sh
node evals/log.ts compare 12,13 10
```
