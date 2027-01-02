# Make another eval run

An eval runs only when the user asks for it. After a change to `review-code`, the standard is one run of `/review-code` and one of `/review-code -n 3` on each host, on the models that the kit pins. When the user names one host, model or option, run only that.

## Before you start

- Tell the user the expected cost, time and share of the weekly limits, from `runs.md`. Judging uses the Claude plan, also for Codex reviews. Ask before you add a run.
- Check that Claude Code and Codex are logged in on their plans.
- Install the kit version you want to test by running `node setup.ts` from a checkout of that version. It must stay installed and unchanged until the reviews end, so tell the user. Judging doesn't need it.

## Run it

Work in a clone of the kit, not in the checkout, so that other work there cannot change the version under test:

```sh
git clone --quiet <kit checkout> <scratch>/eval && cd <scratch>/eval
git checkout --quiet <kit commit>
git checkout --quiet d2e70d54 -- evals scripts/executor-run.ts
node evals/review-bench.ts prepare
node evals/review-bench.ts review --host <claude or codex>
node evals/review-bench.ts judge <result set>
```

- The second checkout is only for a kit version without an `evals/` folder. It changes nothing that such a version installs. Name no commit that installs `scripts/`: its harness counts that folder as installed and would report the changed script.
- `review` prints the result set's folder. Pass its last part to `judge`. Each command continues where it stopped when you repeat it.
- `review` starts no new review once the plan's weekly usage reaches 85%. `--stop-at` changes that.
- To run the same setup again, or with another option, set these variables for `review`:

| Variable           | Use                                                                                                                                                                 |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `BENCH_PASSES`     | `3` for `-n 3`. It also raises the limit of agents on Codex from 8 to 20.                                                                                           |
| `BENCH_SUFFIX`     | Added to the result set's name, for a second run of a setup or a run with other options. `review` only ever continues a set with its own options.                   |
| `BENCH_MODEL`      | Always set it on Claude Code, to a full ID such as `claude-opus-5-6`. The kit pins only `opus`, whose version moves.                                                |
| `BENCH_EFFORT`     | Another effort than the kit pins.                                                                                                                                   |
| `BENCH_AGENT_FILE` | Needed on Codex for another model or effort: a copy of `agents/reviewer.toml` that names both. Set the two variables above to the same values, or no review counts. |

For a new kind of setup, first review two pull requests with `--pr` and check that both count. Another model family on Claude Code also needs `CLAUDE_CODE_SUBAGENT_MODEL_FORCE=1` in what `claudeLaunch` returns. No run has tried that.

## Check the judging

1. Read every `check:` line of `judge`. It names a finding that may miss its match.
2. Add each finding that a line reports as dropped, and correct wrong file paths, in that review's `findings.json`. Rename its `judged/` folder and run `judge` again.
3. Set the severity of findings that a review lists in a table or under a heading, because the conversion can leave it out. This needs no new judging, and no score in this log uses it.

## Add it to the log

Run these in the branch that will carry the new entry, not in the clone, because `log.ts` writes to its own folder:

```sh
node evals/log.ts record <result set folder> <run number>
node evals/log.ts tables
```

`tables` fills in the tables of `README.md` and the table and notes of `runs.md`. Edit the rest by hand:

- **In `runs.json`:** the run's `notes` with anything that differs from the setup below, `attempts` when reviews had to run again, and the last pull request merged into a new kit version in `kits`. Then repeat `tables`.
- **In `runs.md`:** the time and the weekly limits, when the run falls outside their ranges. `review` prints the weekly usage after each review, and that counts everything else that uses the plan meanwhile.
- **In `README.md`:** the sentences under § *What the numbers say*. Compute each gap with `log.ts compare`. Write no comparison into a run's notes unless a reader needs it to trust the number.

## How `compare` judges a gap

It redraws the 25 pull requests 10,000 times, and the runs too when a side has several. It calls a gap larger than chance when the 95% interval of the redrawn gaps excludes zero and the gap is at least 7 points.

- **Why both conditions:** the interval alone called two runs of one setup different in 6 to 9% of simulated pairs, more often than the 5% it promises. Going by how much the runs so far vary, 95% of the gaps between two single runs of one setup stay below 7 points.
- **What it cannot see:** anything that shifts a whole run, such as a change of the model behind the same name.
- **One defect in several files:** the judge matches a finding only with problems in the file it names. A review that writes six findings for one defect in six files scores six, and one finding for all of them scores one. `compare` names the pull requests with the largest differences, so check them before you trust a gap.

## The setup

- **Benchmark:** ReviewBench at commit `64281f31df0863f584544d481463d9efe14d8dfb`, all 25 pull requests of `corpus/test/test.json`. 35 of the known problems are high, 128 medium and 179 low.
- **Reviews:** one per pull request, in a fresh copy of the repository without a remote or a description. The prompt is `/review-code main...change` on Claude Code and `$review-code main...change` on Codex, with `-n 3` added for such a run.
- **Isolation:** no network, no web tools and no MCP servers. The answer key, earlier results, this log with the kit's Git history, other sessions, task notes and credentials are blocked. Claude Code loads user settings only, and Codex ignores the user's config.
- **Limits:** four reviews at once and 60 minutes per review.
- **A review counts** when its `Review pass:` line reports every requested reviewer as complete, all of them ran on the run's model and effort, any hidden improvements announced in the skill's wording or found by their `🔵 FYI` marker were read in full, and the installed kit did not change.
- **Judging:** Claude Sonnet 5 at low effort splits each review into findings. ReviewBench's own `scripts/eval/eval.ts` then judges them with Sonnet 5.

## Scripts and saved results

`review-bench.ts` and `review-bench-judge.ts` run and judge the reviews. `log.ts` owns `runs.json` and the tables. `setup.ts` installs nothing from this folder, and CI doesn't test it. The trial with two pull requests is the check that the scripts still work with the current hosts.

`review` and `judge` keep the replies, findings and judgments under `~/.local/state/agents-kit/review-bench/<benchmark commit>/results/`. They quote the answer key, so no review may read them. `log.ts` needs them only to record a run.
