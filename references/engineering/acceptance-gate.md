# Engineering Acceptance Gate

What the acceptance gate runs when the domain is code. Apply it to task completion and to completion claims from `implement` and `fix-findings`, independently of goal wording or repository declarations.

## Acceptance-gate recipe

Verify each criterion against the **shipped behavior**, not against your record of the work: run the actual command, exercise the actual flow, observe the actual output. A record describes intent, not current state.

Spot-checking a prior `met` goal (drift or resume): open the file or run the command it cites and confirm the behavior still holds. Flag a regressed result before trusting its prior verdict. Reading a historically completed task does not reopen it solely because this live gate or its per-goal evidence was introduced. There, a `met` goal without live evidence is neither drift nor unmet. A new completion claim, including one from `in-review`, or an independently observed regression takes the current gate.

**Goals verified after the session (`(external)`).** A code goal confirmed only downstream carries the `(external)` marker in `goals.md`. Needing live evidence does not by itself earn the marker. Tag a marked goal `pending live` while it awaits a preproduction or production check (§ *Live evidence per goal*). Tag it `pending external` while other confirmation is unavailable. Either way, park the task at `in-review` until a later run confirms it (`../workflow/acceptance-criteria.md`, `../workflow/task-lifecycle.md`). The deployment and browser checks below apply even when no such goal exists. Do not add a goal merely to track a pending check.

## Resolve live targets

For each affected deployable target, inspect repository instructions, manifests, CI/release configuration, and dependency consumers. Resolve the repository, expected source/build identity, preprod and prod environments, Argo CD application/context, Kubernetes context/namespace/workload, and frontend URL where applicable. A library change includes deployed consumers affected by that change. A package registry is the production environment of a package the work publishes. Its check observes the expected version there and a clean install of it. A mixed repository is resolved per affected target, not by its repository label.

A per-PR preview deployment is a preproduction environment. Its expected release is the commit its preview job built from the PR's final code. That is often the PR's merge commit, even when the plan names the head. A preview check stays evidence after the PR merges or the base branch moves. It lapses when a push changes the PR's code. A preview removed because its PR closed is `not applicable` from then on, citing that cleanup. A goal visible only on previews that has not passed by then stays `pending live` until it passes on a later PR's preview whose build contains this PR's merge, so merging early does not waive the check. A production check counts while the deployed commit contains the PR's merge.

Relevant configured runbook entries can supply mapping evidence (`../workflow/runbook.md`). Stored observations do not satisfy the live checks below.

For each target and environment, record either the verification to perform or an evidence-backed `not applicable` reason. A repository declaration can supply mapping details but does not enable or disable this gate. A local-only tool or library with no affected deployed consumer can be `not applicable`; name the evidence that rules out a deployed runtime. An environment supported as absent can be `not applicable`. Unknown target mapping, missing tools or credentials, unavailable expected environments, and unproven absence stay pending, recorded per `../workflow/task-lifecycle.md` § *Companion result file*. Lack of access is never evidence of non-applicability.

The resolved target classification also selects later finalization health under `../workflow/task-delivery-edges.md` § *Verification source after delivery*. For supported non-deployable work, apply `./boundary-scope.md` § *Reference and delta* to the current work product.

## Live evidence per goal

This section covers the goals of a task with a plan. `implement` keeps only the per-environment checks below, because it records no verdict that could wait.

A goal in `goals.md`, unless the plan defers it, needs live evidence when its outcome appears in a preproduction or production environment of an affected target: a page, an API response, or a published package or site. Who the goal names does not matter. A goal seen only locally or in repository files, such as a lint rule, a script, or a guide, needs none.

In the plan's `## Live verification`, each check names the goals it exercises. A check exercises a goal when it observes the goal's main outcome. Tests or local runs of the delivered code can cover the goal's other states. When no permitted check can reach that outcome, list the goal there with the reason instead. Permitted checks are read-only observation, writes kept in an isolated browser context, and an authorized test account. A condition the browser can force on the deployed page is reachable. Missing access, a future rollout, and a state that a check already scheduled in the plan will reach are pending, not unreachable. Any other state that only a later date brings, and the browser cannot force, is unreachable.

Tag such a goal `met` only when its Acceptance entry cites a passed check that exercised it on the delivered release. One environment is enough, though each applicable environment still gets its own check below. For an unreachable goal, cite a test or local run that forced its state on the delivered code, a passed check that the release is deployed, and the reason.

Before parking a goal as `pending live`, exercise its main outcome locally on the delivered code wherever that is possible, so a broken goal cannot park. Earlier local evidence on the same code counts. A local failure makes the goal `unmet`. A `pending live` entry cites the local evidence, or why the outcome cannot be reached locally.

Until a live check passes, tag the goal `pending live`, `(external)` or not, and park at `in-review`. A reported confirmation is not a passed check. When the plan names the user as verifier, observe the check read-only in their signed-in browser session, and ask them to perform any write it needs (`../workflow/browser-tools.md`). A check that fails on a goal makes that goal `unmet`. When the plan neither names such a goal on a check nor lists it as unreachable, match it to a check yourself or add a journey leg.

## Observe each applicable environment

Identify the intended commit/build and its deployed image or revision through the repository's release path. Use read-only observations against the resolved target. For Argo CD, `argocd app get <app> -o json` exposes application state; `argocd app wait <app> --sync --health --timeout <seconds>` bounds a wait for sync and health. For Kubernetes, `kubectl --context <context> -n <namespace> get <kind>/<name> -o json` exposes workload state and image references. `kubectl --context <context> -n <namespace> get pods -l <workload-selector> -o json` exposes running container image identities. `kubectl --context <context> -n <namespace> rollout status <kind>/<name> --timeout=<duration>` checks rollout progress. Resolve installed CLI versions and exact selectors at run time. A rollout status watch may follow a newer rollout; pin `--revision=<number>` where supported and verify the observed workload and running pod image identity against the intended release after the wait. Green sync, health, or rollout alone cannot prove the expected change is running. [Argo CD app get](https://argo-cd.readthedocs.io/en/stable/user-guide/commands/argocd_app_get/), [Argo CD app wait](https://argo-cd.readthedocs.io/en/stable/user-guide/commands/argocd_app_wait/), [kubectl get](https://kubernetes.io/docs/reference/kubectl/generated/kubectl_get/), [kubectl rollout status](https://kubernetes.io/docs/reference/kubectl/generated/kubectl_rollout/kubectl_rollout_status/).

For a frontend target, open its URL in each applicable environment on that release and exercise the changed browser journey, including required failure or empty states. For a backend target, exercise the goal's live functional behavior as well as deployment health. Record environment, target, expected and observed release, observation time, workload health, check, outcome, and supporting evidence; include URL and behavior for browser checks.

An observed functional failure or wrong healthy revision remains unmet work. A future rollout, missing access, or unavailable check remains pending downstream verification, not completed delivery. Read-only observation grants no permission for Argo sync, deployment, rollout mutation, or production test writes.
