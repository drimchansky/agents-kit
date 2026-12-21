A code review of one change produced the output at the end of this message. A list of known issues in that change comes before it.

For each known issue, decide whether the review reported it. An issue counts as reported when the review names the same defect, even when it explains the defect differently or gives a nearby line. A finding that only touches the same file or code, without naming that defect, does not count. For each reported issue, give a short quote from the review, or the number of its finding, as evidence. Leave the evidence empty for an issue the review did not report.

Give each known issue a grade. Use "absent" for an issue the review did not report. For a reported issue, use the grade the review gives it:

- "critical" or "major" when the review reports it as a Critical or a Major finding.
- "lower" when the review grades it below Major, or lists it as a note, a suggestion, an improvement, or an FYI item instead of a graded finding.
- "unstated" when the review grades none of its findings.
{grades}
When the review reports an issue in more than one place, use the highest of those grades.

Then list the review's findings that match no known issue. {unmatched} For each one, give its severity as the review states it, or "unstated" when the review states none. Give its location as the review gives it, and summarize it in one sentence.

Answer with one verdict for every known issue below, naming each id exactly once.

Known issues:

{entries}

Review output:

<review>
{input}
</review>
