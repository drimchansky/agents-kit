# Editing tests

Apply root `AGENTS.md`. Before changing a suite, read its paragraphs in `references/maintenance/tests.md`; select checks through `references/maintenance/repository.md` § *Change routing*.

Keep suites dependency-free. Choose, isolate, and retain checks under `references/maintenance/tests.md` § *Testing strategy*. Sources contain no comments.

The live doctor probe, live executor smoke, live start-orca journeys, and live Orca adapter journeys (`references/maintenance/tests.md` § *Opt-in live start-orca journeys* and § *Opt-in live Orca adapter journeys*) remain opt-in. Read their maintenance sections only when that live work is intended; the executor smoke, the start-orca journeys, and the adapter journeys require a request for live model calls.
