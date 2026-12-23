# Eval log

Every scored eval run of a kit skill, with what it takes to repeat it and compare the results. Add an entry for each new run and never overwrite an old one.

## Scores so far

ReviewBench setup, 25 pull requests, one review each:

| Rank | Review                       | Reviewer             | Kit commit | Real problems found | High or medium severity | Findings judged valid | Findings per PR | Cost per PR | Run |
| ---- | ---------------------------- | -------------------- | ---------- | ------------------- | ----------------------- | --------------------- | --------------- | ----------- | --- |
| 1    | `review-code` on Claude Code | Opus 5.6 at xhigh    | `971c9598` | 51%                 | 64%                     | 91%                   | 27.5            | $4.12       | 3   |
| 2    | `review-code` on Codex       | GPT-6.2 Sol at xhigh | `971c9598` | 36%                 | 50%                     | 87%                   | 15.0            | 3.5M tokens | 4   |
| 3    | Claude Code's `/code-review` | Opus 5.6 at xhigh    | none       | 32%                 | 50%                     | 92%                   | 11.6            | $2.07       | 2   |

Rank 1 leads both others by more than chance. The gap between ranks 2 and 3 can be chance.

## Repeat an eval

"Run the same eval" means the ReviewBench setup below on the named host, with only the kit commit changed. Compare the new run with the last one on the same host.

1. Commit the skill change and install it with `node setup.ts`. The kit must stay installed unchanged until the reviews end.
2. Tell the user the expected cost and time from the last run on that host. The request covers one review and one judging per pull request. Ask before you add a host or more iterations.
3. Run the eval outside the checkout. The kit ships no eval scripts. The ones that produced run 4 are in commit `94d2494b` of PR #126, and a throwaway clone can borrow them:

    ```sh
    git clone --quiet <kit checkout> <scratch>/eval && cd <scratch>/eval
    git checkout --quiet <kit commit>
    git fetch --quiet https://github.com/drimchansky/agents-kit.git refs/pull/126/head
    git checkout --quiet 94d2494b -- scripts/review-bench.ts scripts/review-bench-judge.ts scripts/executor-run.ts
    node scripts/review-bench.ts prepare
    node scripts/review-bench.ts review --host <claude or codex>
    node scripts/review-bench.ts judge <result set>
    node scripts/review-bench.ts compare <result set> <earlier result set>
    ```

    `review` prints the result set's name. Each command continues where it stopped when it is repeated. Every `check:` line of `judge` names a finding that may miss its match, so read them all.
4. Add the run to this file: a row in the ranking, an entry under § *Runs*, and its counts per pull request. State every difference from the setup.

A gap below about 7 points can be chance with 25 pull requests and one iteration.

## ReviewBench setup

- **Benchmark:** [ReviewBench](https://github.com/review-bench/ReviewBench) at commit `64281f31df0863f584544d481463d9efe14d8dfb`, all 25 pull requests of `corpus/test/test.json`. Its answer key lists 342 real problems: 35 high, 128 medium and 179 low.
- **Iterations:** one counted review per pull request and one judging per review.
- **Repositories:** the benchmark's mirrors, with the base commit on `main`, the head commit on `change`, `change` checked out and no remote. Each review gets a fresh copy. It gets no pull request description.
- **Prompt:** `/review-code main...change` on Claude Code and `$review-code main...change` on Codex.
- **Models:** the session and the reviewers it starts run on the model and effort that the kit pins for its reviewer.
- **Isolation:** no network and no web tools. The answer key, earlier results, other sessions, task notes and credentials are blocked. On Claude Code the session runs in its sandbox with user settings only and no MCP servers. On Codex it runs with `--ignore-user-config`, a permission profile that denies those paths, and at most 8 agents.
- **Limits:** four reviews at once, 60 minutes per review, and no new review once the plan's weekly usage reaches 85%.
- **A review counts** when its `Review pass:` line reports a complete delegated pass, every reviewer ran on the pinned model and effort, and the installed kit did not change. Any other review runs again.
- **Conversion:** Claude Sonnet 5 at low effort splits a review into findings. The severity and the file path come from the review's own text.
- **Judge:** ReviewBench's unchanged `scripts/eval/eval.ts` with Claude Sonnet 5, called through `claude -p`.
- **Real problems found:** the share of the answer key that at least one finding matches. **Findings judged valid:** the share that matches a real problem or that the judge confirms as a new one.
- **Chance:** a 95% interval of the gap over 10,000 random redraws of the 25 pull requests. A gap whose interval holds zero can be chance.

## Runs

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

## Saved data

The replies, findings and judgments are on the maintainer's machine, under `~/.local/state/agents-kit/review-bench/64281f31df0863f584544d481463d9efe14d8dfb/results/`. They quote the answer key, so no review may read them. If they are gone, this file still holds the scores, and a new run needs only the setup above.
