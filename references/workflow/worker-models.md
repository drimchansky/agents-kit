# Choosing a Worker's Model

## Configuration

`workers` is an object with:

- `choices`, an ordered array of objects. Each has a `for` description and a nonempty ordered `use` array of choices with `agent`, `model` and optional `effort`. Use nonempty strings and the orchestrator's exact IDs. Omit effort for the model's usual setting.
- `reserve`, an object mapping agents to numeric percentages to keep, from 0 through 100. Every agent in `choices` needs one. At 0 the agent may be used up.

If preferences are malformed, name the fault and ask. Hold all starts and new jobs until answered, because the limits are unknown. If only an agent's reserve is missing, ask before starting anything on that agent. This and later questions hold only the jobs they concern.

## Choosing

A saved choice counts as the user naming that agent and model.

Pass run instructions to areas. Tell builders what reviewers will need and give reviewers that evidence. Ask before dispatching a review without it.

A plan review needs the user's request or a `/plan-task` Handoff recommending `/review-task`. Either triggers review before implementation.

A worker's job includes answers, corrections and repairs of its findings; reviews are new jobs.

For every start, authorized retry or new job, including an area coordinator:

1. Honor the user's job or run instruction first. Otherwise try only the first matching entry, in order. If none matches, ask once which model this kind of job gets, because a default could break a reserve. The answer is that kind's run instruction.
2. Check the exact choice on the destination machine. Skip an unsupported saved choice and tell the user which to repair with `/init-config`. Never substitute a similar model. Follow the orchestrator's recovery rules before any retry, especially after an uncertain start.
3. Read current usage there for the active account just before starting. If a listing shows none, look for a form of the command that does, such as output for programs. Every applicable reported window must have more than the reserve left. Ignore unrelated windows. With none readable, ask a coordinator with access there to check afresh and decide this start without sharing account details. If none can, skip that agent.
4. Start the first eligible choice with its agent, model and any specified effort, even on retry. Reuse only workers started with exactly that choice. If the user's explicit choice fails either check or the list runs out, ask.
