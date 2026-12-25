# Asking questions

Research the facts and viable options. Settle what the evidence answers. Finish independent authorized work before asking.

Ask the smallest question that settles the user’s preference. Describe each viable option’s consequences neutrally. Give an example where outcomes differ when possible. Explain why you recommend one option or why there is no supportable recommendation. Use free text when the interface would preselect an answer. With only one viable option, explain the constraint, ask only about a remaining consequential choice, and invent no alternatives.

Use the host’s question tool. Under an orchestrator, open no dialog: a worker sends its questions to its coordinator, and a coordinator asks in chat (`./orchestrators.md`). Give each question its own screen, answerable alone with its options and outcomes. Include a reasoned recommendation or explain why none is supportable. Group independent questions up to the tool’s limit, continuing in another dialog as needed. Wait for an answer before asking a dependent question. When the tool is unavailable or fewer than two options are viable, ask in chat and wait.

Proceed when the answer settles the choice. Otherwise reassess the recommendation or the reason none is supportable. Ask only what remains. If neither channel reaches the user, keep dependent work pending.

## Closing questions

When user decisions remain at the end of a run, print the question list once, before opening a closing dialog. If the tool returns answers in-run, ask the eligible questions before the final response. Otherwise carry the unanswered questions into the final response, under its Handoff's Awaiting you slot where the skill closes with one (`./user-facing-messages.md` § *Blocks*).

List without asking entries answerable by evidence, addressed to someone else, declined or deferred this run, or left with fewer than two viable options. Keep optional next steps, including a Handoff's Next routes and proposal line, in chat for the next turn, outside the list and dialog.

If the host dismisses the dialog and ends the turn, open the next response with the result, or with its Handoff where the skill closes with one. Identify the dismissed questions as declined and still unresolved.
