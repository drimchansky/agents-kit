# Review Objects

`review-code` reads this for any argument other than a PR, before it reads the object. Bold step names refer to `../../skills/review-code/SKILL.md` § *Setup*.

## Selecting the form

`--` terminates the object's own tokens, so `-- <path>… -n 3` names one path set and a count. Everything after a `--` is a path set, and no other probe runs. A tracked path spelled like `#<n>` goes after `--`.

A bare positional token naming a directory the recognition set in `./task-layout.md` § *One task, one flat folder* claims is task context (§ *Task folder*).

Probe what remains bare both ways: as pathspecs (`git ls-files --error-unmatch -- <tokens>`), and as a rev or range by splitting the token on `...` or `..` and running `git rev-parse --verify <endpoint>^{commit}` on each side. A token that resolves both ways stops and asks. Only once a form is selected does its own failure stop the review; an argument no form claims stops with a question.

With `-i`, a selected range or path set refuses the flag. Render Output's **Delta refused** line, then review the object in full.

## Task folder

Compare its `result.md` `**Pointers:**` branch with `git branch --show-current` from the session's own checkout. A project-local folder also requires equal `git rev-parse --path-format=absolute --git-common-dir` output at that checkout and the folder. Externally stored folders use the session repository.

When the recorded branch equals the nonempty current branch in that repository, select the no-argument branch object. Immediately run **Determine base branch** and announce `reviewing <branch> vs <base> (from task folder <slug>)` in chat. Then continue Setup's remaining identity and context work with that object's branch kind, base, and PR context.

Otherwise, stop and ask which work the folder tracks (a branch, a range, or a PR), offering the branch its `result.md` `**Pointers:**` line records (repository per `./task-delivery.md` § *Branch and worktree creation* → **Which repository**) and naming `/review-task` alongside; with no recorded branch, ask with no default.

## Range

A range is `<a>..<b>` or `<a>...<b>`, or a single rev standing for `<rev>..HEAD`, a rev being whatever `git rev-parse --verify <rev>^{commit}` accepts. Either range form reviews the diff from `merge-base(a, b)` to `b`, so echo the resolved object back before reviewing (`reviewing <merge-base>...<b>`). The single-rev form names a base by hand, but the kind is `range`, which `/publish-pr-review` posts as `COMMENT`; a review meant to approve the branch runs with no argument.

**Resolve `b` to a SHA here, once** (`git rev-parse --verify <b>^{commit}`) and use that SHA everywhere `b` is recorded or compared. That merge-base is the base, so **Determine base branch** does not run.

In **Gather context**, when `b` is the current branch's HEAD, run the no-argument object's PR lookup (`../../skills/review-code/SKILL.md` § *Setup*). With any other `b`, find the PR whose head is that SHA per `./pr-lookup.md`, naming `isCrossRepository` among its fields. `review-code` is its **no-stop consumer**: no match, no `gh`, or no remote means no PR context. Then read fork status at that SHA per `./pr-lookup.md` § *Fork status at a head SHA*.

## Path set

A path set is arguments naming tracked paths under the repository root, or everything after a `--`. The object is the tracked files the index lists under those paths, from `git ls-files --error-unmatch -- <paths>`. Exit 1 stops the review before anything is launched, naming every pathspec that matched nothing; any other non-zero exit is reported as the git error it is.

Compare the index against the head commit with `git diff --cached --name-status --no-renames HEAD -- <paths>`:

- A staged addition (`A`) has no content at the head SHA. Record it under **Divergence** as staged-only and settle a Critical or Major finding there by the verify route `./agent-fanout.md` fixes.
- A `git rm --cached` path (`D`) is recorded under **Divergence** as dropped from the index though in the head commit.
- A staged edit (`M`) reads from the head SHA like any other path.

A path set has no merge-base: its identity is the head SHA and the digest `git ls-files --full-name --error-unmatch -- <paths> | LC_ALL=C sort | git hash-object --stdin`, computed at the effective root keeping `LC_ALL=C` and `--full-name` (`./reviewer-contract.md` § *Launch packet*). An unmerged path counts once per stage in the digest.

It has neither commits nor a PR: its context is whatever the user gave.
