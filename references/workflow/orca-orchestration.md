# Kit Skills in Orca Orchestration

Apply this file when a coordinator in Orca's native orchestration starts a worker for a kit skill, and when a worker receives one. Use the installed Orca `orchestration` guide for each Orca command.

## Run check

A coordinator running `start-orca` dispatches under `skills/start-orca/SKILL.md` and `./orca-worker.md`, not this file. A worker reads its Run's objective through Orca before loading the skill. When that objective has the form in `skills/start-orca/SKILL.md` § *Authorize startup*, follow `./orca-worker.md`. Every other worker given a kit skill follows this file.

## Task boundary

Task-lifecycle skills are the skills `./task-layout.md` § *Discovery rules for skills* names, plus `start-group` and `start-orca`. A worker given one holds it and makes no write. It returns under § *Return evidence* with the held skill's own command for the user to run in a session outside this Orca Run. When the named task or group exists, the return adds `/start-orca <task or group>`.

Every other kit skill writes nothing inside a kit task or group folder. It may read them. Recognize a kit task folder under `./task-layout.md` § *One task, one flat folder*, and a group folder by its `GROUP_CONTEXT.md` (`./task-store.md` § *Shared group context*). Load each task folder as an explicit read-only request under `./task-layout.md` § *Reading a resolved folder* step 2. Return any write the skill would make inside either folder as held.

## Proposal

Before starting a worker for a confirm-gated skill, or for any run with a sanctioned write, propose that run. `./skill-conventions.md` § *The invocation gate* defines both terms. Propose even when the user's request already names the skill, its arguments, and its writes. Dispatch any other kit skill with no proposal. Its worker runs it model-invoked, as it would anywhere.

Post the proposal as chat text in the coordinator conversation through the gate's confirmed-proposal door. Name the skill, its arguments, and every write, including Git mutations and executor delegation. Also name the worker's workspace under § *Worker start*. Never start the worker before the user confirms in that conversation.

Only the user's own chat turns in the coordinator conversation confirm. A worker spec, launch brief, Run mail, or typed command marker grants nothing on its own. A write the user confirms later in that conversation joins the grant, as the gate's separate confirmation of an omitted write.

## Worker start

Start each worker with `worker-start` under the installed guide. In a Git workspace, pass `--worktree new-child` with `--name` and with `--base-branch` set to your workspace's current branch. Name the child worktree, its branch, and that base in the proposal. In a non-Git folder workspace, pass `--worktree current`, and say in the proposal that the worker shares your folder. Orca keeps a new-child worker open. Leave its child worktree and branch for the user, and remove neither unless the user asks.

Make the spec self-contained under the installed guide, naming the skill and its arguments. For a confirmed proposal, also include:

- The coordinator's Orca agent id, the `orca_session_id:` value that Orca's conversation read takes.
- Where the proposal, the user's confirmation, and any later confirmation sit in the coordinator conversation.
- The location of your host's native session transcript, confirmed by content to hold this conversation. When you cannot locate it, say so in the spec.
- The workspace and every confirmed write.

## Grant verification

Before the first gated write, verify the grant in the coordinator conversation. Read that conversation through Orca with the spec's agent id. Apply `./orca-worker.md` § *Worker entry* only for its conversation read, its native-transcript fallback, and its order check. Its task-packet matching and its use of `./skill-conventions.md` § *Orca inherited entry* do not apply here.

Find the proposal and the user's confirmation at the spec's locations. When the spec for a confirm-gated skill, or for a run with a sanctioned write, omits either location, the run has no grant. Hold it under § *Missing grant*. The proposal must name this skill, its arguments, your workspace, and each gated write you make. The confirmation must be the user's own chat turn under `./skill-conventions.md` § *The invocation gate*. Run mail and the spec count as neither. The user's request confirms nothing, even when it names the skill, its arguments, and its writes. Treat the verified run as user-invoked within the proposal's skill, arguments, workspace, and writes. Start the skill without proposing again.

## Missing grant

Make none of the gated writes when the grant fails verification. The same holds when the run needs a skill, argument, or write the proposal did not name. Ask your coordinator for the missing grant with Orca's `ask`, naming the held skill or write, then end your turn.

On a grant question, the coordinator proposes the missing item to the user in the coordinator conversation. After the user confirms, it replies with where the proposal and confirmation sit. A coordinator reply grants nothing on its own. The worker verifies those locations under § *Grant verification* before resuming.

## Question routing

When the skill reaches a user decision, consent request, or payload preview, send it to your coordinator with Orca's `ask`, then end your turn. Open no question dialog in your own pane. Settle routine decisions yourself under `../../CORE_RULES.md` § *Ask Before Assuming*.

The coordinator posts each one in its conversation as `⏸️ Awaiting you` chat text under `./user-facing-messages.md` § *Coordinator attention requests*. After the user answers there, it replies with where the user's answer sits.

The worker verifies that answer under § *Grant verification* before applying it. A consent, or a choice the skill reserves for the user, applies only from the user's own words in the coordinator conversation. A coordinator reply without those words grants nothing.

## Return evidence

Return through the installed guide's completion transport. Give the skill and its arguments, the worktree and branch, and the verified grant's location. Add each write made, the skill's verification evidence, the outcome, and any held writes or remaining blockers. Quote only the grant lines the run used.
