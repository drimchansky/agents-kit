# Eval log

Every scored eval run of a kit skill, with what it takes to repeat it and compare the results. Add an entry for each new run and never overwrite an old one.

## Scores so far

ReviewBench setup, 25 pull requests, one review each:

| Rank | Review                       | Reviewer              | Kit commit | Real problems found | High or medium severity | Findings judged valid | Findings per PR | Cost per PR | Run |
| ---- | ---------------------------- | --------------------- | ---------- | ------------------- | ----------------------- | --------------------- | --------------- | ----------- | --- |
| 1    | `review-code` on Claude Code | Opus 5.6 at xhigh     | `971c9598` | 51%                 | 64%                     | 91%                   | 27.5            | $4.12       | 3   |
| 2    | `review-code` on Claude Code | Opus 5.6 at xhigh     | `971c9598` | 46%                 | 59%                     | 92%                   | 25.7            | $3.98       | 6   |
| 3    | `review-code` on Claude Code | Opus 5.6 at high      | `971c9598` | 44%                 | 58%                     | 89%                   | 22.3            | $2.94       | 5   |
| 4    | `review-code` on Codex       | GPT-6.2 Sol at xhigh  | `971c9598` | 36%                 | 50%                     | 87%                   | 15.0            | 3.5M tokens | 4   |
| 5    | `review-code` on Codex       | GPT-6.2 Sol at xhigh  | `971c9598` | 36%                 | 50%                     | 84%                   | 15.9            | 3.7M tokens | 7   |
| 6    | `review-code` on Codex       | GPT-6.3 Astra at high | `971c9598` | 35%                 | 48%                     | 86%                   | 17.4            | 2.5M tokens | 8   |
| 7    | Claude Code's `/code-review` | Opus 5.6 at xhigh     | none       | 32%                 | 50%                     | 92%                   | 11.6            | $2.07       | 2   |

- **Opus 5.6 on Claude Code beats both GPT models on Codex** by more than chance, in every pairing of ranks 1 to 3 with ranks 4 to 6.
- **Opus at high against xhigh is open.** High is 2.6 points behind run 6, which can be chance, and 7.0 behind run 3, whose findings were converted differently. It costs about a quarter less.
- **GPT-6.3 Astra at high and GPT-6.2 Sol at xhigh are level.** Astra uses about a third fewer tokens.
- **The same kit, model and effort do not score the same twice.** Runs 3 and 6 differ by 4.4 points, less than 2 of them from a different conversion of the findings. Runs 4 and 7 differ by 0.3.

## Repeat an eval

"Run the same eval" means the ReviewBench setup below on the named host, with only the kit commit changed. Compare the new run with every earlier run on the same host, model and effort. When the user names a model or an effort, keep the kit commit and change only those. On Claude Code, name the exact model version as § *Changes to the scripts* says, because the kit pins only the alias `opus`.

1. Commit the skill change and install it with `node setup.ts`. When only the model or effort changes, install the logged kit commit instead, by running `node setup.ts` in the clone of step 3 after its first checkout. Tell the user first that this puts their live kit back to that commit, and reinstall the current kit after the reviews. In both cases the kit must stay installed unchanged until the reviews end.
2. Tell the user the expected cost and time from the last run on that host. The request covers one review and one judging per pull request. Ask before you add a host or more iterations. Check that Claude Code is logged in on a Claude plan, also for a Codex run, because Claude converts and judges the reviews of both hosts.
3. Run the eval outside the checkout. The kit ships no eval scripts. The ones that produced run 4 are in commit `98938df9` of PR #126, and a throwaway clone can borrow them. Make the changes under § *Changes to the scripts* before the first review.

    ```sh
    git clone --quiet <kit checkout> <scratch>/eval && cd <scratch>/eval
    git checkout --quiet <kit commit>
    git fetch --quiet https://github.com/drimchansky/agents-kit.git refs/pull/126/head
    git checkout --quiet 98938df9 -- scripts/review-bench.ts scripts/review-bench-judge.ts scripts/executor-run.ts
    node scripts/review-bench.ts prepare
    node scripts/review-bench.ts review --host <claude or codex>
    node scripts/review-bench.ts judge <result set>
    node scripts/review-bench.ts compare <result set> <earlier result set>
    ```

    `review` prints the result set's folder. Pass only its last part, such as `codex-971c9598d852`, to `judge` and `compare`. Each command continues where it stopped when it is repeated. Every `check:` line of `judge` names a finding that may miss its match, so read them all.

    `judge` skips a review that it has scored. To score one again after a correction, rename its `judged/` folder and repeat `judge`. After a change to the conversion, move its `findings.json` aside too. Leave a `findings.json` that you corrected by hand in place, because `judge` reuses it.
4. Add the run to this file: a row in the ranking, an entry under § *Runs*, and its counts per pull request. State every difference from the setup.

A gap below about 7 points can be chance with 25 pull requests and one iteration. `compare` can call a smaller gap "larger than chance", because its interval covers the choice of pull requests and not how much a repeated run varies. It says so about high or medium severity in runs 3 and 6, which had the same kit, model and effort. Their different conversions of the findings may be part of the reason.

### Changes to the scripts

Runs 5 to 8 needed these changes to `scripts/review-bench.ts` from `98938df9`, except where an item says that no run has tried it. The kit and its installed copy stay untouched.

- **Model, effort and name:** `readPins` returns the asked model and effort, and the result set's name gets a suffix. Without the suffix, a second run on the same kit commit finds the first run's results and starts nothing.
- **Opus version:** on Claude Code, `readPins` returns the full model ID of the run you compare with, such as `claude-opus-5-6`, even when only the kit commit changes. The alias `opus` moves to each new Opus version, and the script accepts any of them. With the full ID, the reviewers follow the session's version and the script rejects any other. No run has tried it.
- **Reviewer on Claude Code:** another effort or Opus version needs nothing more. `CLAUDE_CODE_EFFORT_LEVEL`, which the script sets, overrides the effort that the reviewer agent pins. For another model family, add `CLAUDE_CODE_SUBAGENT_MODEL_FORCE=1` to the environment that `claudeLaunch` returns. Without it, the reviewers stay on Opus and no review counts. No run has tried it, so review one pull request with `--pr` first.
- **Reviewer on Codex:** `--model` changes only the session. Pass `-c agents.reviewer.config_file="<file>"` with a copy of `agents/reviewer.toml` that names the other model and effort.
- **Blocked paths on Codex:** block each private entry of `~/.codex` by name, not the whole folder. Codex tells the model which paths are blocked but not which folders inside them are allowed, so Astra often refused to open the kit's own files.
- **This log:** `setup.ts` installs it with the rest of `references/`, so a review could read earlier results. Add every copy of `references/maintenance` to `privatePaths`: under `~/.claude`, `~/.codex` and `~/.local/share/agents-kit`, in the kit checkout and in the clone. No run has tried it, so check on one pull request per host that the log is blocked and the rest of `references/` still opens.
- **File paths:** the judge matches a finding only with known problems in the same file. Read `a.ts:4,9` and `a.ts:4, b.ts:7` as the first file they name.

After `judge`, set the severity of findings that a review lists in a table from the heading above the table. The script leaves them without one, which lowers only the Critical and Major score.

## ReviewBench setup

- **Benchmark:** [ReviewBench](https://github.com/review-bench/ReviewBench) at commit `64281f31df0863f584544d481463d9efe14d8dfb`, all 25 pull requests of `corpus/test/test.json`. Its answer key lists 342 real problems: 35 high, 128 medium and 179 low.
- **Iterations:** one counted review per pull request and one judging per review.
- **Repositories:** the benchmark's mirrors, with the base commit on `main`, the head commit on `change`, `change` checked out and no remote. Each review gets a fresh copy. It gets no pull request description.
- **Prompt:** `/review-code main...change` on Claude Code and `$review-code main...change` on Codex.
- **Models:** the session and the reviewers it starts run on the model and effort that the kit pins for its reviewer, unless the run's entry names others.
- **Isolation:** no network and no web tools. The answer key, earlier results, this log, other sessions, task notes and credentials are blocked. On Claude Code the session runs in its sandbox with user settings only and no MCP servers. On Codex it runs with `--ignore-user-config`, a permission profile that denies those paths, and at most 8 agents.
- **Limits:** four reviews at once, 60 minutes per review, and no new review once the plan's weekly usage reaches 85%.
- **A review counts** when its `Review pass:` line reports a complete delegated pass, every reviewer ran on the run's model and effort, and the installed kit did not change. Any other review runs again.
- **Conversion:** Claude Sonnet 5 at low effort splits a review into findings. The severity and the file path come from the review's own text.
- **Judge:** ReviewBench's unchanged `scripts/eval/eval.ts` with Claude Sonnet 5, called through `claude -p`.
- **Real problems found:** the share of the answer key that at least one finding matches. **Findings judged valid:** the share that matches a real problem or that the judge confirms as a new one.
- **Chance:** a 95% interval of the gap over 10,000 random redraws of the 25 pull requests. A gap whose interval holds zero can be chance.

## Runs

Runs 5 to 8 were made together to compare models and efforts on one kit commit.

### Run 8: `review-code` on Codex with GPT-6.3 Astra, 2026-12-23

- **Kit commit:** `971c9598d852d9163bca22efd59e88f515b33353`
- **Host and reviewer:** Codex 0.179.0, `gpt-6.3-astra` at high, in place of the pinned `gpt-6.2-sol` at xhigh
- **Iterations:** 1 per pull request; 25 counted out of 40. In the other 15 attempts, a reviewer read the blocked `~/.codex` folder as covering the kit's own files and stopped without trying to open them. All 15 repeats counted after the blocked paths were named one by one.
- **Results:** 120 of 342 real problems (35%), 15 of 35 high (43%), 79 of 163 high or medium (48%), 375 of 436 findings valid (86%). Critical and Major findings alone: 89 of 342 (26%) and 73 of 163 (45%).
- **Against run 7:** 0.9 points behind (interval -3.2 to 4.4) and 1.8 on high or medium (-4.4 to 7.8), both possibly chance
- **Against run 6:** 11.4 points behind (6.1 to 16.7) and 10.4 on high or medium (2.9 to 17.5), both more than chance
- **Cost:** 61.5M tokens, 56.4M of them cached, and 3.1M for the attempts that did not count; weekly usage went from 29% to 36%. Judging cost $50.54 at API prices.
- **Time:** about 40 minutes of reviewing, 12.0 for the longest review; about 50 minutes of judging
- **Differences from the setup:** the changed model and effort. The 10 reviews that counted at first ran with all of `~/.codex` blocked, and the 15 repeats with its private entries blocked by name. The severities of 130 findings were corrected after judging, 128 of them in `DisciplinedSoftware/Codebase-Conversion` and `simnaut/emdash`. Three replies name `gpt-6.2-sol` as a reviewer, but the session logs show Astra for every response.
- **Saved as:** `codex-971c9598d852-astra-high`

### Run 7: `review-code` on Codex with GPT-6.2 Sol, second run, 2026-12-23

- **Kit commit:** `971c9598d852d9163bca22efd59e88f515b33353`
- **Host and reviewer:** Codex 0.179.0, `gpt-6.2-sol` at xhigh
- **Iterations:** 1 per pull request; 25 counted out of 32. In the other 7 attempts, Sol ended within seconds, before it had seen any code. It offered a "defensive" review or said that it could not complete one. Run 4 had no such attempt.
- **Results:** 123 of 342 real problems (36%), 16 of 35 high (46%), 82 of 163 high or medium (50%), 335 of 397 findings valid (84%). Critical and Major findings alone: 94 of 342 (27%) and 73 of 163 (45%).
- **Against run 4, the same setup:** 0.3 points behind (interval -2.4 to 3.1) and level on high or medium (-4.4 to 3.6), both possibly chance
- **Against run 6:** 10.5 points behind (5.2 to 16.1) and 8.6 on high or medium (2.1 to 15.9), both more than chance
- **Cost:** 92.3M tokens, 86.6M of them cached; weekly usage went from 36% to 41%. Judging cost $38.20 at API prices.
- **Time:** about 45 minutes of reviewing, 12.5 for the longest review; about 50 minutes of judging
- **Differences from the setup:** 19 reviews ran with the private entries of `~/.codex` blocked by name, and the last 6 with the whole folder blocked, as in run 4. Attempts ended early under both: 6 of 25 and 1 of 7. One severity was corrected after judging.
- **Saved as:** `codex-971c9598d852-sol-xhigh-2`

### Run 6: `review-code` on Claude Code with Opus 5.6 at xhigh, second run, 2026-12-23

- **Kit commit:** `971c9598d852d9163bca22efd59e88f515b33353`
- **Host and reviewer:** Claude Code 2.1.357, `claude-opus-5-6` at xhigh
- **Iterations:** 1 per pull request; 25 of 25 counted at the first try
- **Results:** 159 of 342 real problems (46%), 18 of 35 high (51%), 96 of 163 high or medium (59%), 588 of 642 findings valid (92%). Critical and Major findings alone: 90 of 342 (26%) and 68 of 163 (42%).
- **Against run 3, the same kit and model:** 4.4 points behind (interval 0.0 to 9.1), possibly chance, and 5.5 on high or medium (0.6 to 9.9)
- **Against run 2:** 14.0 points ahead (9.4 to 18.8) and 8.6 on high or medium (3.4 to 13.9), both more than chance
- **Cost:** $99.41 for the reviews and $67.44 for judging, at API prices, plus $12.05 for judgings that were replaced
- **Time:** about 55 minutes of reviewing, 204 minutes summed over the reviews and 16.7 for the longest; about 85 minutes of judging
- **Differences from the setup:** six reviews were judged again after 62 file paths were corrected. Run 3's conversion chose a file for findings that name none, and this one does not. That explains less than 2 points of the gap to run 3.
- **Saved as:** `claude-971c9598d852-opus-xhigh-2`

### Run 5: `review-code` on Claude Code with Opus 5.6 at high, 2026-12-23

- **Kit commit:** `971c9598d852d9163bca22efd59e88f515b33353`
- **Host and reviewer:** Claude Code 2.1.357, `claude-opus-5-6` at high, in place of the pinned xhigh
- **Iterations:** 1 per pull request; 25 of 25 counted at the first try
- **Results:** 150 of 342 real problems (44%), 19 of 35 high (54%), 94 of 163 high or medium (58%), 499 of 558 findings valid (89%). Critical and Major findings alone: 93 of 342 (27%) and 72 of 163 (44%).
- **Against run 6:** 2.6 points behind (interval -1.1 to 6.5) and 1.2 on high or medium (-3.6 to 6.9), both possibly chance
- **Against run 3:** 7.0 points behind (3.1 to 11.3) and 6.7 on high or medium (2.0 to 11.4)
- **Against run 7:** 7.9 points ahead (4.3 to 11.7) and 7.4 on high or medium (2.0 to 13.5), both more than chance
- **Cost:** $73.42 for the reviews and $54.64 for judging, at API prices, plus $1.50 for judgings that were replaced
- **Time:** about 40 minutes of reviewing, 144 minutes summed over the reviews and 15.6 for the longest; about 60 minutes of judging
- **Differences from the setup:** the changed effort. Three reviews were judged again after 7 file paths were corrected.
- **Saved as:** `claude-971c9598d852-opus-high`

### Run 4: `review-code` on Codex, 2026-12-23

- **Kit commit:** `971c9598d852d9163bca22efd59e88f515b33353`
- **Host and reviewer:** Codex 0.179.0, `gpt-6.2-sol` at xhigh
- **Iterations:** 1 per pull request; 25 of 25 counted at the first try
- **Results:** 124 of 342 real problems (36%), 17 of 35 high (49%), 82 of 163 high or medium (50%), 326 of 374 findings valid (87%). Critical and Major findings alone: 99 of 342 (29%) and 77 of 163 (47%).
- **Against run 3:** 14.6 points behind (interval 10.4 to 19.1) and 14.1 on high or medium (7.4 to 21.8), both more than chance
- **Against run 2:** 3.8 points ahead (-2.1 to 9.5) and level on high or medium (-8.8 to 8.1), both possibly chance
- **Cost:** 88.0M tokens, 82.5M of them cached; weekly usage went from 23% to 28%. Judging cost $38.43 at API prices.
- **Time:** about 40 minutes of reviewing, 11.4 for the longest review; about 80 minutes of judging
- **Differences from the setup:** five reviews were converted and judged a second time, after a fix to how file paths are read. In `simnaut/emdash`, the severities were corrected after judging, which the judge never sees.
- **Saved as:** `codex-971c9598d852`

### Run 3: `review-code` on Claude Code, 2026-12-23

- **Kit commit:** `971c9598d852d9163bca22efd59e88f515b33353`
- **Host and reviewer:** Claude Code 2.1.357, `claude-opus-5-6` at xhigh
- **Iterations:** 1 per pull request; 25 counted out of 26. The review of `PaulStSmith/figlet-comment-generator` ended before its reviewer reported and ran again.
- **Results:** 174 of 342 real problems (51%), 19 of 35 high (54%), 105 of 163 high or medium (64%), 629 of 688 findings valid (91%). Critical and Major findings alone: 94 of 342 (27%) and 75 of 163 (46%).
- **Against run 2:** 18.4 points ahead (interval 12.9 to 24.3) and 14.1 on high or medium (6.6 to 21.4), both more than chance
- **Cost:** $103.03 for the counted reviews and about $72 for judging, at API prices
- **Time:** 193 minutes summed over the counted reviews, 16.2 for the longest
- **Differences from the setup:** made with earlier one-off scripts, together with run 2. Other sessions' files were not blocked, but no review opened one. The model also chose the severity and the full path during conversion, so a repeat on the same kit commit can differ slightly.
- **Saved as:** `claude-971c9598d852`

### Run 2: Claude Code's `/code-review`, 2026-12-23

- **Kit commit:** none, because the kit is not involved
- **Host and reviewer:** Claude Code 2.1.357, `claude-opus-5-6` at xhigh
- **Prompt:** `/code-review xhigh --max-findings default`
- **Iterations:** 1 per pull request; 25 of 25 counted at the first try
- **Results:** 111 of 342 real problems (32%), 19 of 35 high (54%), 82 of 163 high or medium (50%), 266 of 289 findings valid (92%). This review gives no severities.
- **Cost:** $51.82 for the reviews and about $22 for judging, at API prices
- **Time:** 157 minutes summed over the reviews, 13.7 for the longest
- **Differences from the setup:** the same as in run 3
- **Saved as:** `claude-code-review`

### Run 1: planted bugs, 2026-12-21 (retired setup)

The kit's own test cases from PR #115, which was closed. Both kit reviews caught every planted bug, so this setup could not show an improvement. Do not repeat it or compare it with a ReviewBench run.

- **Kit commit:** `e345e1ebfc881f5647455eb551d60e1542c2cbf0`
- **Cases:** three pull requests against a demo app, with 12 planted bugs and 5 more real bugs that earlier reviews had found, plus one pull request without bugs
- **Iterations:** 3 to 5 reviews per case; the table counts the scored ones on the three cases with bugs
- **Hosts:** Claude Code 2.1.353 and Codex 0.179.0
- **Judge:** `claude-opus-5-5` at high effort, twice per review. The two judgings agreed on every verdict.

| Rank | Review                       | Reviewer             | Other real bugs caught | Noise per review | Cost per review | Judged reviews |
| ---- | ---------------------------- | -------------------- | ---------------------- | ---------------- | --------------- | -------------- |
| 1    | Claude Code's `/code-review` | Opus 5.5 at xhigh    | 60%                    | 0.9              | $2.73           | 9              |
| 2    | `review-code` on Codex       | GPT-6.2 Sol at xhigh | 37%                    | 2.9              | not recorded    | 11             |
| 3    | `review-code` on Claude Code | Opus 5.5 at xhigh    | 18%                    | 0.0              | $4.56           | 10             |

This ranking favours `/code-review`: it had supplied all five of the other bugs, and every finding of a review without severities counted.

## ReviewBench results per pull request

Real problems found, with high and medium severity in brackets, and valid findings out of all findings. A later run needs these counts to compute its interval.

| Pull request                               | Known problems | Run 2 found | Run 2 valid | Run 3 found | Run 3 valid | Run 4 found | Run 4 valid |
| ------------------------------------------ | -------------- | ----------- | ----------- | ----------- | ----------- | ----------- | ----------- |
| AA-Factory/aafactory-prototype#17          | 9 (6)          | 3 (3)       | 4 of 4      | 8 (6)       | 6 of 7      | 5 (4)       | 5 of 6      |
| allan-mobley-jr/gimmes#468                 | 6 (3)          | 2 (1)       | 3 of 4      | 4 (2)       | 7 of 9      | 2 (1)       | 1 of 3      |
| ardevd/jadx-collaboration#3                | 8 (5)          | 2 (2)       | 3 of 4      | 3 (2)       | 10 of 12    | 4 (2)       | 6 of 6      |
| AY2526S2-CS2103T-W14-3/tp#152              | 14 (4)         | 3 (2)       | 5 of 5      | 5 (3)       | 14 of 14    | 4 (2)       | 9 of 14     |
| brexhq/CrabTrap#15                         | 15 (6)         | 5 (4)       | 8 of 8      | 6 (4)       | 15 of 20    | 3 (2)       | 6 of 7      |
| brianc/node-postgres#3650                  | 11 (5)         | 5 (3)       | 10 of 10    | 6 (3)       | 12 of 13    | 5 (4)       | 7 of 10     |
| cmik/apilix#12                             | 32 (20)        | 8 (6)       | 25 of 25    | 14 (12)     | 66 of 69    | 11 (10)     | 46 of 46    |
| DisciplinedSoftware/Codebase-Conversion#1  | 29 (15)        | 11 (9)      | 23 of 25    | 20 (12)     | 67 of 72    | 17 (13)     | 35 of 39    |
| gagneurlab/PROTRIDER#10                    | 21 (10)        | 7 (6)       | 17 of 18    | 12 (8)      | 36 of 39    | 11 (6)      | 22 of 23    |
| k1LoW/gh-copilot-review#9                  | 7 (5)          | 4 (3)       | 8 of 9      | 5 (3)       | 12 of 14    | 4 (3)       | 6 of 9      |
| konturio/disaster-ninja-fe#1230            | 13 (7)         | 6 (4)       | 13 of 16    | 5 (4)       | 10 of 10    | 7 (5)       | 8 of 8      |
| Marvell-Consulting/statswales-frontend#626 | 6 (4)          | 0 (0)       | 2 of 2      | 3 (3)       | 7 of 7      | 0 (0)       | 1 of 2      |
| mheuss/chronicle#14                        | 10 (1)         | 0 (0)       | 6 of 8      | 5 (0)       | 27 of 28    | 3 (0)       | 12 of 13    |
| NCATSTranslator/translator-ingests#336     | 17 (8)         | 9 (6)       | 10 of 11    | 9 (5)       | 20 of 22    | 6 (5)       | 14 of 14    |
| PaulStSmith/figlet-comment-generator#32    | 9 (7)          | 2 (2)       | 3 of 4      | 4 (3)       | 11 of 16    | 2 (1)       | 7 of 9      |
| PierreJanineh/TechDebtMCP#135              | 9 (3)          | 2 (1)       | 4 of 7      | 5 (1)       | 16 of 18    | 2 (0)       | 9 of 16     |
| renedierking/LANdalf#88                    | 6 (4)          | 1 (1)       | 5 of 5      | 3 (2)       | 8 of 8      | 1 (1)       | 6 of 6      |
| scotthamilton77/agents-config#1            | 24 (9)         | 2 (2)       | 6 of 7      | 5 (2)       | 16 of 20    | 1 (1)       | 4 of 8      |
| scottlz0310/Mcp-Docker#29                  | 22 (12)        | 10 (8)      | 19 of 20    | 11 (8)      | 37 of 42    | 7 (6)       | 12 of 15    |
| sdsykes/fastimage#165                      | 14 (3)         | 6 (2)       | 11 of 11    | 7 (2)       | 15 of 18    | 4 (1)       | 8 of 11     |
| simnaut/emdash#2                           | 6 (3)          | 2 (1)       | 25 of 25    | 2 (1)       | 114 of 119  | 2 (1)       | 57 of 59    |
| superhighfives/pika#200                    | 18 (8)         | 7 (6)       | 17 of 17    | 10 (6)      | 29 of 30    | 8 (5)       | 15 of 18    |
| superyyrrzz/ForgeMap#106                   | 15 (7)         | 7 (5)       | 9 of 11     | 8 (6)       | 12 of 15    | 7 (5)       | 7 of 7      |
| vanyastaff/nebula#224                      | 9 (4)          | 3 (2)       | 15 of 18    | 7 (3)       | 40 of 44    | 5 (2)       | 14 of 15    |
| wirechat/wirechat#183                      | 12 (4)         | 4 (3)       | 15 of 15    | 7 (4)       | 22 of 22    | 3 (2)       | 9 of 10     |

| Pull request                               | Run 5 found | Run 5 valid | Run 6 found | Run 6 valid | Run 7 found | Run 7 valid | Run 8 found | Run 8 valid |
| ------------------------------------------ | ----------- | ----------- | ----------- | ----------- | ----------- | ----------- | ----------- | ----------- |
| AA-Factory/aafactory-prototype#17          | 7 (5)       | 10 of 12    | 5 (5)       | 8 of 10     | 4 (3)       | 4 of 10     | 4 (3)       | 4 of 5      |
| allan-mobley-jr/gimmes#468                 | 4 (1)       | 5 of 5      | 4 (2)       | 7 of 9      | 2 (1)       | 1 of 3      | 2 (1)       | 2 of 5      |
| ardevd/jadx-collaboration#3                | 4 (3)       | 8 of 11     | 3 (2)       | 12 of 13    | 3 (2)       | 7 of 7      | 3 (2)       | 6 of 6      |
| AY2526S2-CS2103T-W14-3/tp#152              | 5 (3)       | 15 of 17    | 5 (3)       | 18 of 19    | 5 (3)       | 11 of 16    | 4 (2)       | 14 of 17    |
| brexhq/CrabTrap#15                         | 7 (4)       | 15 of 16    | 9 (4)       | 14 of 15    | 4 (3)       | 7 of 7      | 5 (3)       | 9 of 9      |
| brianc/node-postgres#3650                  | 4 (2)       | 10 of 11    | 6 (3)       | 15 of 17    | 4 (3)       | 6 of 8      | 5 (3)       | 7 of 10     |
| cmik/apilix#12                             | 13 (11)     | 48 of 52    | 13 (10)     | 51 of 53    | 10 (9)      | 35 of 37    | 6 (6)       | 19 of 21    |
| DisciplinedSoftware/Codebase-Conversion#1  | 19 (11)     | 57 of 63    | 19 (10)     | 60 of 65    | 18 (12)     | 34 of 39    | 16 (13)     | 44 of 51    |
| gagneurlab/PROTRIDER#10                    | 9 (7)       | 21 of 23    | 8 (6)       | 33 of 38    | 11 (6)      | 28 of 29    | 10 (7)      | 25 of 27    |
| k1LoW/gh-copilot-review#9                  | 5 (3)       | 9 of 10     | 4 (3)       | 11 of 13    | 5 (3)       | 8 of 11     | 4 (3)       | 7 of 10     |
| konturio/disaster-ninja-fe#1230            | 7 (5)       | 12 of 14    | 5 (4)       | 12 of 12    | 6 (5)       | 7 of 8      | 5 (3)       | 7 of 9      |
| Marvell-Consulting/statswales-frontend#626 | 2 (2)       | 5 of 5      | 2 (2)       | 6 of 6      | 0 (0)       | 3 of 4      | 2 (2)       | 1 of 2      |
| mheuss/chronicle#14                        | 1 (0)       | 14 of 16    | 1 (0)       | 18 of 21    | 1 (0)       | 7 of 11     | 3 (0)       | 14 of 17    |
| NCATSTranslator/translator-ingests#336     | 9 (5)       | 14 of 15    | 10 (6)      | 21 of 25    | 6 (5)       | 15 of 16    | 6 (5)       | 14 of 14    |
| PaulStSmith/figlet-comment-generator#32    | 2 (1)       | 17 of 20    | 4 (3)       | 15 of 17    | 1 (1)       | 8 of 11     | 2 (1)       | 12 of 14    |
| PierreJanineh/TechDebtMCP#135              | 4 (2)       | 13 of 15    | 4 (2)       | 11 of 12    | 4 (0)       | 9 of 13     | 4 (1)       | 12 of 15    |
| renedierking/LANdalf#88                    | 1 (1)       | 6 of 8      | 2 (1)       | 7 of 9      | 1 (1)       | 6 of 6      | 1 (1)       | 1 of 2      |
| scotthamilton77/agents-config#1            | 2 (2)       | 11 of 13    | 5 (3)       | 16 of 17    | 1 (1)       | 8 of 12     | 4 (2)       | 9 of 13     |
| scottlz0310/Mcp-Docker#29                  | 8 (6)       | 24 of 28    | 10 (8)      | 27 of 28    | 8 (6)       | 12 of 13    | 8 (7)       | 15 of 16    |
| sdsykes/fastimage#165                      | 6 (2)       | 13 of 17    | 6 (2)       | 11 of 13    | 4 (2)       | 6 of 6      | 4 (2)       | 8 of 10     |
| simnaut/emdash#2                           | 2 (1)       | 93 of 101   | 2 (1)       | 126 of 135  | 2 (1)       | 66 of 74    | 1 (0)       | 84 of 93    |
| superhighfives/pika#200                    | 10 (6)      | 25 of 26    | 10 (5)      | 23 of 23    | 8 (5)       | 14 of 16    | 7 (4)       | 16 of 17    |
| superyyrrzz/ForgeMap#106                   | 8 (5)       | 8 of 11     | 8 (5)       | 8 of 10     | 7 (6)       | 7 of 7      | 7 (5)       | 7 of 8      |
| vanyastaff/nebula#224                      | 5 (2)       | 28 of 31    | 5 (2)       | 32 of 36    | 4 (1)       | 14 of 20    | 4 (1)       | 26 of 29    |
| wirechat/wirechat#183                      | 6 (4)       | 18 of 18    | 9 (4)       | 26 of 26    | 4 (3)       | 12 of 13    | 3 (2)       | 12 of 16    |

## Saved data

The replies, findings and judgments are on the maintainer's machine, under `~/.local/state/agents-kit/review-bench/64281f31df0863f584544d481463d9efe14d8dfb/results/`. The changed scripts of runs 5 to 8 are in `harness/` next to `results/`. The results quote the answer key, so no review may read them. If they are gone, this file still holds the scores, and a new run needs only the setup above. `compare` then cannot read the earlier run, so compute the gap and its interval from the counts per pull request. In each redraw, a run's score is its problems found divided by the known problems, each summed over the drawn pull requests.
