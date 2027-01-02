# Maintaining agents-kit

This guide applies to the agents-kit source repository. Without agents-kit's always-on core rules in context, read [CORE_RULES.md](./CORE_RULES.md) before task-specific sources.

## Writing standard

- Focus on agent actions. State conditions, not steps. Give each state one line, and everything unplanned one way out. Grant permissions once.
- Omit Don't Rationalize, Red flags, CRITICAL and bare Verification sections.
- Cut or reword before adding. Give each rule one short reason. Remove design history and repeated ownership or loading notes.
- Keep invariants and direct owner pointers beside their actions. Replace defensive lists with their invariant unless omission risks a wrong write, Git mutation, deletion or false report.
- In kit-prose reviews, a missed case without a cited run it broke (transcript, task record, PR thread) is Minor, overriding `references/engineering/review.md` § *Calibrate Severity*. Fix it with a reason or invariant, keeping the exception above. Dropped cases keep their severity. Lengthen `plan-task` or `implement-task` only to fix a failure in a cited run.
- Follow `references/workflow/skill-conventions.md` § *Cold citations*. Keep helper, suite and installer rationale in maintenance references.
- Write one idea per sentence, aiming for 20 words. Avoid em-dash chains and “X is what Y”. Reserve `never` and `MUST` for invariants. No size script or ratchet.

## Ownership

Edit the authoritative owner: skills own protocols; workflow/domain references own shared guidance; templates own copy-ready task shapes; `.agents/tasks/` owns task records.

Detailed installer, helper, suite, plugin, and mirror ownership is in `references/maintenance/repository.md` § *Ownership*. Read that section when changing those boundaries.

## User-facing changes

In kit work, the user-facing class in `CORE_RULES.md` § *Ask Before Assuming* covers what a skill prints, asks, or writes for the user. It also covers what a skill does on the user's behalf, such as commits, pushes, posts, and spend. Rule placement, helper structure, and coordination between coordinators, executors, and reviewers are technical.

## The `.ts` sources are unchecked by design

`setup.ts`, `references/hooks/`, `scripts/`, `evals/`, and `tests/` use zero dependencies and direct Node type stripping. **Node 23.6 or newer is the supported floor for every `.ts` and `.mts` source.** State that floor only here.

There is no build, typechecker, linter, formatter, or graph-aware test scope. Select affected checks at local health boundaries under § *Change routing*.

Read `references/maintenance/repository.md` § *Type stripping and verification* when revisiting this support or verification choice.

## Source contracts

Before editing a helper, read `scripts/AGENTS.md`; before editing a suite, read `tests/AGENTS.md`.

For installer edits, read `references/maintenance/repository.md` § *Source contracts*. For helper edits, read its § *Shared conventions* and the helper's section in `references/maintenance/scripts.md`.

Runtime CLI/stdout/exit contracts stay in `references/scripts/<name>.md`. Maintainer-only helper contracts stay in `references/maintenance/scripts.md`; suite contracts stay in `references/maintenance/tests.md`. Sources contain no comments. Change caller-facing contracts at their owner in the same edit.

## Change routing

Inspect affected skills, direct references, and relevant Git history before editing. Reverse-search shared-contract consumers across `skills/`, `references/`, `scripts/`, `evals/`, `agents/`, and `CORE_RULES.md`.

For installation or adapter changes, inspect `tests/setup-install.test.ts` and `scripts/health-check.ts` together. Read the surface-to-suite mapping in `references/maintenance/repository.md` § *Change routing* when selecting checks.

After corpus prose edits, run `node scripts/dup-check.ts .`. Resolve duplicate rules to owner citations; intentional copies require an explained `tests/dup-allow.json` entry under `references/maintenance/scripts.md` § *`scripts/dup-check.ts`*. Update dependent consumers only when their consumed contract changes.

## Consumer lists

Derive citation lists by reverse search. Retain semantic registries where search cannot recover uncited consumers or classification reasons. Record sanctioned copies and update every affected mirror together.

Before changing a registry or mirrored contract, read `references/maintenance/repository.md` § *Consumer lists* for the semantic registries and mirror/import obligations.
