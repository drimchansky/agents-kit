# Design to Code

## Source of truth

- [ ] Pin the exact node/frame/page ID or route. A file-only URL is not a source: ask for the exact node and never guess.
- [ ] Read full node context before coding. Metadata and screenshots cannot substitute. On failure, retry smaller nodes or report.
- [ ] Without tools, measure images as readings, not tokens; inspect prototype DOM/styles/states.
- [ ] Record URLs/IDs/tools per Record binding and task `CONTEXT.md` References.
- [ ] Before each screen/component, specify node/viewport and screenshot or DOM/style criteria.

## Hint priority

Apply this priority:

1. Component mappings: use the mapped project component.
2. Component documentation: follow linked usage/constraints.
3. Designer annotations: treat states, behavior, and copy as requirements.
4. Tokens: map to project equivalents; surface missing equivalents instead of hard-coding.
5. Raw values: use screenshots for intent, translating into project layout (`css.md`).

## Reuse first

- [ ] Search/reuse components/layouts/tokens before coding.
- [ ] Adapt reference code to project stack; no unchanged pastes.
- [ ] Unmapped elements: scoped components or findings, excluding inline one-offs.

## Assets

- [ ] Exported assets only; no invented SVGs/placeholders/authored icons.
- [ ] Download exact export bytes before committing; URLs expire. Use real sources for dynamic content.
- [ ] Reuse icons only when glyphs visibly match.
- [ ] Size assets/boxes from design (`performance.md` § *CLS*).

## What the design leaves out

- [ ] Ask or state assumptions for responsive gaps; do not invent breakpoints (`css.md` § *Responsive Design*).
- [ ] Check hover/focus/loading/empty/error/disabled states/annotations; ask about gaps.
- [ ] Verify names, roles, focus, and contrast independently (`accessibility.md`).
- [ ] Keep literal copy; ask before shipping apparent placeholders.

## Verify

The coordinator screenshots every supported theme (`../workflow/browser-tools.md`) at device scale 1, at wide and phone widths or design sizes.

- [ ] Compare with the request/design, the replaced screen (overlays open/closed), the design system, then nearby screens.
- [ ] Check clipping, overlap, crowding, invisible content and missing labels.
- [ ] Where unspecified, find redundant or promotional copy, badges on normal states, meaningless stat tiles, wrappers, nested cards, colored left borders and eyebrow labels.
- [ ] Fix only clear problems in UI this run or plan built. Recheck visuals and affected assertions each round. Undo regressions. Stop at two rounds to avoid churn.
- [ ] Briefly list screens/widths, fixes, remaining problems, older issues, preferences and unchecked screens in the final report. For designs, report all deviations/reasons, token mappings and asset substitutions.

## Delegating a design unit

Packet: URLs/IDs/mappings/missing tokens/answered gaps (`../workflow/executor-contract.md` § *Launch packet*). Executors fetch via inherited MCP tools and return § *Verify*'s design items; no pre-read dump. Unavailable/denied access: send the coordinator's verbatim read as identified outside-root content.
