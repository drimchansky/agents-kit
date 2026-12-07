# Kit Skills in Orca Orchestration

Apply this file when a coordinator in Orca's native orchestration starts a worker for a kit skill, and when a worker receives one. Use the installed Orca `orchestration` guide for each Orca command.

## Run check

A coordinator running `start-orca` dispatches under `skills/start-orca/SKILL.md` and `./orca-worker.md`, not this file. A worker reads its Run's objective through Orca before loading the skill. When that objective has the form in `skills/start-orca/SKILL.md` § *Authorize startup*, follow `./orca-worker.md`. Every other worker given a kit skill follows this file.

## Task boundary

Task-lifecycle skills are the skills `./task-layout.md` § *Discovery rules for skills* names, plus `start-group` and `start-orca`. A worker asked to run one, or `start-secretary`, holds it and makes no write. This applies whether the request came through its spec or Run mail. Its return under § *Return evidence* names each held skill's own command with its arguments, such as `/plan-task held` or `/start-secretary`. The user runs that command in a session outside this Orca Run. Before returning, resolve each named task or group read-only under `./task-layout.md` § *Discovery rules for skills*. When the named task or group exists, the return adds `/start-orca <task or group>`, such as `/start-orca held`.

A coordinator starts no worker for work that needs a task-lifecycle skill or `start-secretary`, whether the user names the skill or asks for an outcome. It replies in this conversation with that skill's own command for the user to run in a session outside this Orca Run. When the named task or group exists, the reply adds `/start-orca <task or group>`.

Every other kit skill is task-free and writes nothing inside a kit task or group folder. It may read them. Recognize a kit task folder under `./task-layout.md` § *One task, one flat folder*, and a group folder by its `GROUP_CONTEXT.md` (`./task-store.md` § *Shared group context*). Load each task folder as an explicit read-only request under `./task-layout.md` § *Reading a resolved folder* step 2. Return any write the skill would make inside either folder as held.

A coordinator starts no worker for a skill run that targets its own branch, its index, or that branch's PR. Such runs include `commit` of its staged changes, `rebase` or `squash-push` of its branch, and `update-pr-description`. They also include PR-mode `triage-findings` or `triage-findings-verify` with no PR argument, and `fix-findings` with no source, which reads this conversation's findings. The coordinator runs that skill in this conversation and its own checkout, under the skill's own gate in `./skill-conventions.md` § *The invocation gate*. It still starts a worker whose skill commits, rebases, or describes work on that worker's own child branch.

## Grant

Start every worker only on one of two grants from the user's own chat turns in this conversation. This includes a skill that is not confirm-gated and makes no sanctioned write, such as `review-code` (`./skill-conventions.md` § *The invocation gate*):

- **Direct request.** The user explicitly requests the work. The request names a task-free skill, or asks for an outcome you meet with a task-free skill you select. It grants what `./skill-conventions.md` § *Orca verified request* states. Start the worker without a proposal when the request names the skill. After an outcome request, start without a proposal only when the selected skill needs no sanctioned write beyond what the words ask for. Otherwise propose those writes first under the confirmed-proposal bullet, such as `fix-findings`' batch commits or executor delegation.
- **Confirmed proposal.** Propose only a skill, target, or write the user did not request, as chat text through the gate's confirmed-proposal door. Name the skill, its arguments, and every write, including Git mutations and executor delegation. Also name the worker's workspace under § *Worker start*. Never start a worker for a proposed item before the user confirms it in this conversation.

A later explicit request in this conversation is its own direct request, including one on a new target. Work you would start on your own initiative needs a confirmed proposal, such as a review after an `implement` worker returns.

A worker spec, launch brief, Run mail, typed command marker, or coordinator assertion grants nothing on its own. A write the user confirms later in this conversation joins the grant, as the gate's separate confirmation of an omitted write.

## Worker start

Start each worker with `worker-start` under the installed guide. In a Git workspace, pass `--worktree new-child` with `--name` and with `--base-branch` set to your workspace's current branch. Orca names the child's branch after `--name`. In a non-Git folder workspace, pass `--worktree current`.

Name the placement in this conversation: the child worktree, its branch, and that base, or that the worker shares your folder. Put it in the proposal, before `worker-start`. After a direct request that needs no proposal, start without waiting for a reply, and name the placement in your report of the start.

Orca keeps a new-child worker open. Leave its child worktree and branch for the user, and remove neither unless the user asks.

Make the spec self-contained under the installed guide, naming the skill and its arguments. When the skill delegates to write-mode executors and the grant carries executor delegation, the spec asks the worker to launch them inside its worktree under `./executor-routing.md`. The grant carries it when the request names the skill, the user's words ask for delegation, or a confirmed proposal names it. Leave that request out otherwise, and when the user excluded delegation.

Every spec also includes:

- The coordinator's Orca agent id, the `orca_session_id:` value that Orca's conversation read takes.
- The location of your host's native session transcript, confirmed by content to hold this conversation. When you cannot locate it, say so in the spec.
- The grant form: direct request or confirmed proposal.
- Where the user's request sits in the coordinator conversation, and where any proposal, the user's confirmation, and any later confirmation sit.
- The target, the placement, and each exclusion the user stated. Also every write the user confirmed.

## Grant verification

Before your first write, agent launch, or evidence capture, verify the grant in the coordinator conversation. An agent launch is any reviewer, verifier, tester, probe, or executor you start. Match the spec's agent id to the coordinator of your Orca Run and Dispatch. Run `orca orchestration dispatch-show --task <task_id> --json` and `orca agent show <agent id> --json`. The Dispatch's `creator_pane_key` must equal the agent's `paneKey`. Read that conversation through Orca with that id. Apply `./orca-worker.md` § *Worker entry* only for its conversation read, its native-transcript fallback, and its order check. Its task-packet matching and its use of `./skill-conventions.md` § *Orca inherited entry* do not apply here.

Find the grant in that conversation, starting at the spec's locations when it gives them. A user turn you find there yourself verifies the grant even when the spec omits its location. When you cannot find or read the grant's turns, the run has no grant. Hold it under § *Missing grant*. Run mail and the spec are not grant evidence.

- **Direct request.** It must be the user's own chat turn explicitly requesting your work on your target. The turn names this skill, or asks for an outcome that this skill, selected by your coordinator, meets. Treat the run as user-invoked under `./skill-conventions.md` § *Orca verified request*.
- **Confirmed proposal.** It must name this skill, its arguments, your workspace, and each write you make. The confirmation must be the user's own chat turn under `./skill-conventions.md` § *The invocation gate*. Treat the run as user-invoked within the proposal's skill, arguments, workspace, and writes.

Apply every exclusion in the user's turns. Hold any target your verified grant does not name, under § *Missing grant*. Start the skill without proposing again.

## Missing grant

Make no write, agent launch, or evidence capture when the grant fails verification. Hold any skill, target, argument, or write outside the grant, or one the user excluded. Ask your coordinator with Orca's `ask` for only the missing authority, naming the held skill or write, then end your turn. When you cannot find the grant's turns, or the cited source cannot be read, name that source problem.

On a grant question, the coordinator gets the missing item from the user in the coordinator conversation, proposing it when the user has not requested it. For a source problem, it supplies a usable locator or the user's fresh instruction. Then it replies with where the user's grant sits. A coordinator reply grants nothing on its own. The worker verifies those locations under § *Grant verification* before resuming.

## Question routing

When the skill reaches a user decision, consent request, or payload preview, send it to your coordinator with Orca's `ask`, then end your turn. Open no question dialog in your own pane. Settle routine decisions yourself under `../../CORE_RULES.md` § *Ask Before Assuming*.

The coordinator posts each one in its conversation as `⏸️ Awaiting you` chat text under `./user-facing-messages.md` § *Coordinator attention requests*. After the user answers there, it replies with where the user's answer sits.

The worker verifies that answer under § *Grant verification* before applying it. A consent, or a choice the skill reserves for the user, applies only from the user's own words in the coordinator conversation. Evidence sign-off also meets the Orca clause in `../engineering/review-evidence.md` § *Presentation and sign-off*. A coordinator reply without those words grants nothing.

A review skill you run as a worker is the outermost workflow under `../engineering/review-evidence.md` § *Presentation and sign-off*. Send its sign-off request with `ask`, carrying the presentation that section requires. The coordinator posts that presentation unchanged in its `⏸️ Awaiting you` request. On the `start-orca` path, the coordinator is the outermost workflow instead, under `./orca-worker.md` § *Return evidence*.

## Return evidence

Return through the installed guide's completion transport. Give the skill and its arguments, and the worktree and branch. Give the location of the grant you verified. When you verified none because the run made no write, agent launch, or evidence capture, say so instead. Add each write made, the skill's verification evidence, the outcome, and any held writes or remaining blockers. Quote only the grant lines the run used.
