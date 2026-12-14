import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { describe, test } from "node:test";
import { NODE_COMPILE_CACHE } from "./fixtures/compile-cache.ts";

const SKILL = new URL("../skills/address-pr-loop/SKILL.md", import.meta.url);
const SECTION = readFileSync(SKILL, "utf8").split("\n## The watch\n")[1].split("\n## ")[0];
const PROGRAM = SECTION.match(/```sh\n([\s\S]+?)```/)?.[1];
assert.ok(PROGRAM);
const RESTART_POLLS = 7;
const SHORT_RESTART = PROGRAM.replace(/\+\+polls >= \d+\b/, `++polls >= ${RESTART_POLLS}`);
assert.notEqual(SHORT_RESTART, PROGRAM);
const SH = existsSync("/bin/dash") ? "/bin/dash" : "/bin/sh";

function page<T>(nodes: readonly T[], totalCount = nodes.length, next: string | null = null) {
  return { nodes, totalCount, pageInfo: { endCursor: next, hasNextPage: next !== null } };
}

function pr(overrides: Record<string, unknown> = {}) {
  return { data: { repository: { pullRequest: {
    id: "PR", state: "OPEN", reviewDecision: null, comments: page([]), reviews: page([]),
    latestOpinionatedReviews: page([]), reviewThreads: page([]), labels: page([]), ...overrides,
  } } } };
}

function comment(
  id: string, body: string, login: string | null = "reviewer",
  authorAssociation = "COLLABORATOR", type = "User",
) {
  return { id, body, authorAssociation, author: login === null ? null : { login, __typename: type } };
}

function opinion(state: string, type: string | null = "User") {
  return { id: `${type}-${state}`, state, author: type === null ? null : { __typename: type } };
}

function label(name: string) {
  return { id: `L-${name}`, name };
}

function thread(comments: ReturnType<typeof page>, isResolved = false) {
  return { id: "THREAD", isResolved, comments };
}

const CLOSED = pr({ state: "CLOSED" });
const MERGED = pr({ state: "MERGED" });
const FIRST = comment("C1", "Improve error handling");
const SECOND = comment("C2", "What about a timeout?");
const EDITED = comment("C1", "Handle this retry too");
const REQUEST = pr({ comments: page([FIRST]) });
const HANG = Symbol("hung read");

function environment(dir: string) {
  return { PATH: `${dir}${delimiter}${process.env.PATH}`, FIXTURE: dir, GH_HOST: "example.com",
    GH_REPO: "example.com/base/repo", PR_NUMBER: "17", PR_AUTHOR: "writer", HANDLED: join(dir, "handled"),
    HEARTBEAT: join(dir, "heartbeat"), STOP: join(dir, "stop"), NODE_COMPILE_CACHE };
}

function execSh(program: string, cwd: string, env: NodeJS.ProcessEnv) {
  return new Promise<{ status: number | null; stdout: string; stderr: string; error?: Error }>(resolve => {
    const child = spawn("sh", ["-c", program], { cwd, env, stdio: ["ignore", "pipe", "pipe"], timeout: 30_000 });
    let stdout = "";
    let stderr = "";
    let error: Error | undefined;
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", chunk => { stdout += chunk; });
    child.stderr.on("data", chunk => { stderr += chunk; });
    child.once("error", cause => { error = cause; });
    child.once("close", status => resolve({ status, stdout, stderr, error }));
  });
}

async function run(
  responses: readonly unknown[], handled: readonly { id: string; body: string }[] = [],
  { stopAt, program = PROGRAM }: { stopAt?: number; program?: string } = {},
) {
  const dir = mkdtempSync(join(tmpdir(), "address-pr-loop-"));
  const env = environment(dir);
  const counter = join(dir, "calls");
  const slept = join(dir, "slept");
  try {
    writeFileSync(env.HANDLED, JSON.stringify(handled));
    writeFileSync(counter, "0\n");
    writeFileSync(slept, "0\n");
    if (stopAt === 0) writeFileSync(env.STOP, "");
    responses.forEach((response, i) => {
      if (response === HANG) writeFileSync(join(dir, `hang-${i}`), "");
      else if (response !== null) writeFileSync(join(dir, `page-${i}`), JSON.stringify(response) + "\n");
    });
    writeFileSync(join(dir, "gh"), `#!${SH}
[ "$*" = 'api graphql --hostname example.com --input -' ] || exit 2
IFS= read -r n < "$FIXTURE/calls"
printf '%s\\n' "$((n + 1))" > "$FIXTURE/calls"
IFS= read -r request
printf '%s' "$request" > "$FIXTURE/request-$n"
if [ -f "$FIXTURE/hang-$n" ]; then
  trap '' TERM
  exec /bin/sleep 30
fi
IFS= read -r page < "$FIXTURE/page-$n" || exit 1
printf '%s' "$page"
`, { mode: 0o755 });
    writeFileSync(join(dir, "sleep"), `#!${SH}
IFS= read -r slept < "$FIXTURE/slept"
if [ $((slept % 60)) -eq 0 ]; then
  [ -f "$HEARTBEAT" ] && [ ! -s "$HEARTBEAT" ] || exit 2
  printf 'sleeping' > "$HEARTBEAT"
else
  IFS= read -r beat < "$HEARTBEAT"
  [ "$beat" = sleeping ] || exit 2
fi
slept=$((slept + $1))
printf '%s\\n' "$slept" > "$FIXTURE/slept"
if [ -n "$STOP_AT" ] && [ "$slept" -ge "$STOP_AT" ]; then
  : > "$STOP"
fi
`, { mode: 0o755 });
    const result = await execSh(program, dir, { ...env, STOP_AT: stopAt ? String(stopAt) : "" });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stderr, "");
    const seconds = Number(readFileSync(slept, "utf8"));
    if (stopAt === undefined) {
      assert.equal(readFileSync(env.HEARTBEAT, "utf8"), "", "terminal iteration did not clear the heartbeat");
      assert.equal(seconds % 60, 0, "the watch ended partway through a minute");
    }
    const calls = Number(readFileSync(counter, "utf8"));
    return {
      output: result.stdout.trimEnd(),
      seconds,
      minutes: seconds / 60,
      requests: Array.from({ length: calls }, (_, i) => JSON.parse(readFileSync(join(dir, `request-${i}`), "utf8"))),
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("address-pr-loop", { concurrency: 6 }, () => {
  test("90 quiet polls print a restart and read nothing further", async () => {
    const result = await run([...Array(90).fill(pr()), MERGED]);
    assert.equal(result.output, "restart: 90 polls");
    assert.equal(result.minutes, 89);
    assert.equal(result.requests.length, 90);
  });

  test("startup waits five observed quiet minutes for an existing conversation comment", async () => {
    const result = await run(Array(6).fill(REQUEST));
    assert.equal(result.output, "comments: 1 (C1)");
    assert.equal(result.minutes, 5);
    assert.deepEqual(result.requests[0].variables, { owner: "base", name: "repo", number: 17 });
    const query: string = result.requests[0].query;
    for (const field of ["comments", "reviews", "reviewThreads", "latestOpinionatedReviews", "labels"]) {
      assert.match(query, new RegExp(`\\b${field}\\(first: \\d+\\)`));
    }
    for (const field of ["comments", "reviews"]) {
      assert.match(query, new RegExp(`\\b${field}\\(first: \\d+\\) \\{ nodes \\{ [^}]*\\bauthorAssociation\\b[^}]*\\bauthor \\{[^}]*\\blogin\\b[^}]*\\b__typename\\b`));
    }
    assert.match(query, /\breviewThreads\(first: \d+\) \{ nodes \{ id isResolved comments\(first: \d+\) \{ nodes \{ [^}]*\bauthorAssociation\b[^}]*\bauthor \{[^}]*\blogin\b[^}]*\b__typename\b/);
    assert.doesNotMatch(query, /writersOnly:\s*true/);
  });

  test("a bot review restarts the quiet interval and an author reply leaves it running", async () => {
    const botReview = comment("R2", "What about a timeout?", "review-bot[bot]", "NONE", "Bot");
    const changed = pr({ comments: page([FIRST]), reviews: page([botReview]) });
    const authorReply = pr({ comments: page([FIRST, comment("A", "Checking", "writer")]), reviews: page([botReview]) });
    const result = await run([...Array(4).fill(REQUEST), changed, changed, ...Array(4).fill(authorReply)]);
    assert.equal(result.output, "comments: 2 (C1, R2)");
    assert.equal(result.minutes, 9);
  });

  test("author comments, blank reviews, resolved threads and unchanged handled versions stay quiet until the restart", async () => {
    const quiet = pr({
      comments: page([FIRST, comment("A", "Understood", "Writer")]),
      reviews: page([comment("R", "   ")]), reviewThreads: page([thread(page([SECOND]), true)]),
    });
    const result = await run(Array(RESTART_POLLS).fill(quiet), [FIRST], { program: SHORT_RESTART });
    assert.equal(result.output, "restart: 90 polls");
    assert.equal(result.minutes, RESTART_POLLS - 1);
  });

  test("null-author comments stay quiet without failing the poll regardless of association", async () => {
    const observed = pr({
      comments: page([comment("N1", "Please add a test", null, "COLLABORATOR"), comment("N2", "Another note", null, "NONE")]),
      reviews: page([comment("N3", "Review body", null, "OWNER")]),
      reviewThreads: page([thread(page([comment("N4", "Thread note", null, "MEMBER")]))]),
    });
    const result = await run([...Array(6).fill(observed), CLOSED]);
    assert.equal(result.output, "closed: CLOSED");
    assert.equal(result.minutes, 6);
  });

  for (const [label, eligibleComment] of [
    ["OWNER User", comment("E1", "Check edge case", "owner-user", "OWNER", "User")],
    ["MEMBER User", comment("E2", "Check edge case", "member-user", "MEMBER", "User")],
    ["COLLABORATOR User", comment("E3", "Check edge case", "collab-user", "COLLABORATOR", "User")],
    ["Bot with NONE association", comment("E4", "Check edge case", "review-bot[bot]", "NONE", "Bot")],
  ] as const) {
    test(`an eligible ${label} comment starts a round`, async () => {
      const result = await run(Array(6).fill(pr({ comments: page([eligibleComment]) })));
      assert.equal(result.output, `comments: 1 (${eligibleComment.id})`);
      assert.equal(result.minutes, 5);
    });
  }

  test("non-bot comments without write access stay quiet and do not reset an active quiet interval", async () => {
    const ineligible = ["NONE", "CONTRIBUTOR", "FIRST_TIMER", "FIRST_TIME_CONTRIBUTOR", "MANNEQUIN"];
    const outsiderComments = ineligible.map((assoc, i) => comment(`O${i}`, `Outsider ${assoc}`, `outsider-${i}`, assoc, "User"));
    const quiet = pr({
      comments: page(outsiderComments.slice(0, 2)),
      reviews: page(outsiderComments.slice(2, 4)),
      reviewThreads: page([thread(page(outsiderComments.slice(4)))]),
    });
    const quietResult = await run([...Array(6).fill(quiet), CLOSED]);
    assert.equal(quietResult.output, "closed: CLOSED");
    assert.equal(quietResult.minutes, 6);

    const arriving = ineligible.map((_, i) => pr({
      comments: page([FIRST, ...outsiderComments.slice(0, i + 1)]),
    }));
    const intervalResult = await run([REQUEST, ...arriving]);
    assert.equal(intervalResult.output, "comments: 1 (C1)");
    assert.equal(intervalResult.minutes, 5);
  });

  test("PR author comments stay quiet case-insensitively even when OWNER or Bot and preserve an active quiet interval", async () => {
    const selfComments = pr({
      comments: page([comment("A1", "Self owner note", "WRITER", "OWNER", "User")]),
      reviews: page([comment("A2", "Self bot summary", "Writer", "NONE", "Bot")]),
      reviewThreads: page([thread(page([comment("A3", "Self bot thread", "wRiTeR", "OWNER", "Bot")]))]),
    });
    const quietResult = await run([...Array(6).fill(selfComments), CLOSED]);
    assert.equal(quietResult.output, "closed: CLOSED");
    assert.equal(quietResult.minutes, 6);

    const withSelfArrivals = pr({
      comments: page([FIRST, comment("A4", "Author update", "WRITER", "OWNER", "User")]),
      reviews: page([comment("A5", "Author bot update", "Writer", "NONE", "Bot")]),
    });
    const intervalResult = await run([REQUEST, REQUEST, withSelfArrivals, withSelfArrivals, withSelfArrivals, withSelfArrivals]);
    assert.equal(intervalResult.output, "comments: 1 (C1)");
    assert.equal(intervalResult.minutes, 5);
  });

  test("non-Bot actor types without write access stay quiet and null-author arrivals preserve an active quiet interval", async () => {
    const quiet = pr({
      comments: page([comment("M1", "Imported note", "ghost-mannequin", "MANNEQUIN", "Mannequin")]),
      reviews: page([comment("O1", "Org review", "org-account", "NONE", "Organization")]),
      reviewThreads: page([thread(page([comment("B1", "Lowercase bot type", "fake-bot", "NONE", "bot")]))]),
    });
    const quietResult = await run([...Array(6).fill(quiet), CLOSED]);
    assert.equal(quietResult.output, "closed: CLOSED");
    assert.equal(quietResult.minutes, 6);

    const withDeletedArrival = pr({
      comments: page([FIRST, comment("N5", "Deleted owner comment", null, "OWNER")]),
    });
    const intervalResult = await run([REQUEST, REQUEST, withDeletedArrival, withDeletedArrival, withDeletedArrival, withDeletedArrival]);
    assert.equal(intervalResult.output, "comments: 1 (C1)");
    assert.equal(intervalResult.minutes, 5);
  });

  test("an eligible Bot reviewer with CONTRIBUTOR association on a review thread starts a round", async () => {
    const botThread = pr({
      reviewThreads: page([thread(page([comment("B2", "Check null guard", "review-bot[bot]", "CONTRIBUTOR", "Bot")]))]),
    });
    const result = await run(Array(6).fill(botThread));
    assert.equal(result.output, "comments: 1 (B2)");
    assert.equal(result.minutes, 5);
  });

  test("handling a round's captured version leaves a later thread reply and a conversation arrival eligible", async () => {
    const arrival = comment("C3", "Please consider a cancellation");
    const next = pr({ reviewThreads: page([thread(page([FIRST, SECOND]))]), comments: page([arrival]) });
    const result = await run(Array(6).fill(next), [FIRST]);
    assert.equal(result.output, "comments: 2 (C2, C3)");
    assert.equal(result.minutes, 5);
  });

  test("an edited body on a handled source starts a fresh interval", async () => {
    const changed = pr({ comments: page([EDITED]) });
    const result = await run([REQUEST, ...Array(6).fill(changed)], [FIRST]);
    assert.equal(result.output, "comments: 1 (C1)");
    assert.equal(result.minutes, 6);
  });

  test("each previously handled body stays quiet when a source returns to that version", async () => {
    const result = await run([...Array(6).fill(REQUEST), MERGED], [FIRST, EDITED]);
    assert.equal(result.output, "closed: MERGED");
    assert.equal(result.minutes, 6);
  });

  const CRLF = comment("C1", "Please handle the retry\r\nwhen the token expires");

  test("a handled record holding the exact CRLF body keeps that source quiet until the restart", async () => {
    const result = await run(Array(RESTART_POLLS).fill(pr({ comments: page([CRLF]) })), [CRLF], { program: SHORT_RESTART });
    assert.equal(result.output, "restart: 90 polls");
    assert.equal(result.minutes, RESTART_POLLS - 1);
  });

  test("a handled record with LF line endings for a CRLF body leaves that source pending by ID", async () => {
    const retyped = { id: CRLF.id, body: CRLF.body.replaceAll("\r\n", "\n") };
    const result = await run(Array(6).fill(pr({ comments: page([CRLF]) })), [retyped]);
    assert.equal(result.output, "comments: 1 (C1)");
    assert.equal(result.minutes, 5);
  });

  test("handled records match only the same ID and byte-identical body, without trimming or Unicode normalization", async () => {
    const walkthrough = comment(
      "BOT", "<!-- walkthrough start -->\r\n## Summary 🐇\r\n\r\n- Café retries ✅\r\n<!-- end -->\r\n",
      "review-bot[bot]", "NONE", "Bot",
    );
    const trailing = comment("W", "Rename the helper ");
    const composed = comment("U", "Caf\u00e9 naming");
    const moved = comment("X", "Improve error handling");
    const result = await run(Array(6).fill(pr({ comments: page([trailing, composed, moved]), reviews: page([walkthrough]) })), [
      walkthrough,
      { id: "W", body: "Rename the helper" },
      { id: "U", body: "Cafe\u0301 naming" },
      { id: "Y", body: moved.body },
    ]);
    assert.equal(result.output, "comments: 3 (U, W, X)");
    assert.equal(result.minutes, 5);
  });

  test("pending source IDs are listed in plain string order across conversation, review and thread sources", async () => {
    const sources = pr({
      comments: page([comment("a9", "Check the retry count")]),
      reviews: page([comment("B1", "Consider a timeout")]),
      reviewThreads: page([thread(page([comment("a10", "Guard the null case")]))]),
    });
    const result = await run(Array(6).fill(sources));
    assert.equal(result.output, "comments: 3 (B1, a10, a9)");
    assert.equal(result.minutes, 5);
  });

  for (const decision of ["APPROVED", null]) {
    test(`a latest human approval ends an open PR when the decision is ${decision}`, async () => {
      const approved = pr({ reviewDecision: decision, latestOpinionatedReviews: page([opinion("APPROVED")]) });
      const result = await run([approved]);
      assert.equal(result.output, "approved: human approval");
      assert.equal(result.minutes, 0);
    });
  }

  for (const [decision, requesterType] of [["APPROVED", "User"], [null, "Bot"]] as const) {
    test(`a human approval with a ${requesterType} change request qualifies under decision ${decision}`, async () => {
      const reviews = [opinion("APPROVED"), opinion("CHANGES_REQUESTED", requesterType)];
      const result = await run([pr({ reviewDecision: decision, latestOpinionatedReviews: page(reviews) })]);
      assert.equal(result.output, "approved: human approval");
      assert.equal(result.minutes, 0);
    });
  }

  test("bot approvals, unknown reviewers, outstanding human changes and a pending required review keep watching", async () => {
    const approved = opinion("APPROVED");
    const polls = [
      pr({ reviewDecision: "APPROVED", latestOpinionatedReviews: page([opinion("APPROVED", "Bot")]) }),
      pr({ reviewDecision: "APPROVED", latestOpinionatedReviews: page([opinion("APPROVED", "Other")]) }),
      pr({ reviewDecision: "APPROVED", latestOpinionatedReviews: page([approved, opinion("APPROVED", "Other")]) }),
      pr({ latestOpinionatedReviews: page([approved, opinion("CHANGES_REQUESTED")]) }),
      pr({ reviewDecision: "REVIEW_REQUIRED", latestOpinionatedReviews: page([approved]) }),
      pr({ reviewDecision: "CHANGES_REQUESTED", latestOpinionatedReviews: page([approved]) }),
    ];
    const result = await run([...polls, CLOSED]);
    assert.equal(result.output, "closed: CLOSED");
    assert.equal(result.minutes, polls.length);
  });

  test("a null-author commented review blocks a human approval without failing the poll", async () => {
    const reviews = page([opinion("APPROVED"), opinion("COMMENTED", null)]);
    const result = await run([...Array(5).fill(pr({ reviewDecision: "APPROVED", latestOpinionatedReviews: reviews })), CLOSED]);
    assert.equal(result.output, "closed: CLOSED");
    assert.equal(result.minutes, 5);
  });

  test("later opinionated pages can prevent or establish human approval", async () => {
    const initial = (first: ReturnType<typeof opinion>) =>
      pr({ latestOpinionatedReviews: page([first], 2, "opinion-cursor") });
    const tail = (last: ReturnType<typeof opinion>) =>
      ({ data: { node: { latestOpinionatedReviews: page([last], 2) } } });
    const result = await run([
      initial(opinion("APPROVED")), tail(opinion("CHANGES_REQUESTED")),
      initial(opinion("APPROVED", "Bot")), tail(opinion("APPROVED")),
    ]);
    assert.equal(result.output, "approved: human approval");
    assert.equal(result.minutes, 1);
    assert.deepEqual(result.requests[1].variables, { id: "PR", cursor: "opinion-cursor" });
    assert.match(result.requests[1].query, /latestOpinionatedReviews\(first: \d+, after: \$cursor\)/);
  });

  test("a thread comment on a nested continuation remains eligible", async () => {
    const firstPage = pr({ reviewThreads: page([thread(page([FIRST], 2, "comment-cursor"))]) });
    const tail = { data: { node: { comments: page([SECOND], 2) } } };
    const result = await run(Array.from({ length: 6 }, () => [firstPage, tail]).flat(), [FIRST]);
    assert.equal(result.output, "comments: 1 (C2)");
    assert.equal(result.minutes, 5);
    assert.deepEqual(result.requests[1].variables, { id: "THREAD", cursor: "comment-cursor" });
    assert.match(result.requests[1].query, /on PullRequestReviewThread \{ comments\(first: \d+, after: \$cursor\) \{ nodes \{ [^}]*\bauthorAssociation\b[^}]*\bauthor \{[^}]*\blogin\b[^}]*\b__typename\b/);
  });

  for (const field of ["comments", "reviews", "reviewThreads"] as const) {
    test(`an unanswered source on the second ${field} page starts a round`, async () => {
      const head = field === "reviewThreads" ? thread(page([FIRST])) : FIRST;
      const tail = field === "reviewThreads" ? { ...thread(page([SECOND])), id: "T2" } : SECOND;
      const firstPage = pr({ [field]: page([head], 2, "next") });
      const nextPage = { data: { node: { [field]: page([tail], 2) } } };
      const result = await run(Array.from({ length: 6 }, () => [firstPage, nextPage]).flat(), [FIRST]);
      assert.equal(result.output, "comments: 1 (C2)");
      assert.equal(result.minutes, 5);
      assert.deepEqual(result.requests[1].variables, { id: "PR", cursor: "next" });
      if (field === "reviewThreads") {
        assert.match(result.requests[1].query, /on PullRequest \{ reviewThreads\(first: \d+, after: \$cursor\) \{ nodes \{ id isResolved comments\(first: \d+\) \{ nodes \{ [^}]*\bauthorAssociation\b[^}]*\bauthor \{[^}]*\blogin\b[^}]*\b__typename\b/);
      } else {
        assert.match(result.requests[1].query, new RegExp(`on PullRequest \\{ ${field}\\(first: \\d+, after: \\$cursor\\) \\{ nodes \\{ [^}]*\\bauthorAssociation\\b[^}]*\\bauthor \\{[^}]*\\blogin\\b[^}]*\\b__typename\\b`));
      }
    });
  }

  test("continuation pages filter ineligible commenters and count eligible bots", async () => {
    const firstPage = pr({ comments: page([FIRST], 4, "next") });
    const tail = {
      data: {
        node: {
          comments: page([
            comment("O9", "Drive-by comment", "outsider", "NONE", "User"),
            comment("N9", "Deleted comment", null, "OWNER"),
            comment("B9", "Bot suggestion", "review-bot[bot]", "NONE", "Bot"),
          ], 4),
        },
      },
    };
    const result = await run(Array.from({ length: 6 }, () => [firstPage, tail]).flat(), [FIRST]);
    assert.equal(result.output, "comments: 1 (B9)");
    assert.equal(result.minutes, 5);
  });

  const WATCHING = "claude-pr-steward-watching";
  const WORKING = "claude-pr-steward-is-working";
  const APPROVAL = page([opinion("APPROVED")]);

  for (const name of [WATCHING, WORKING]) {
    test(`a ${name} label on an open PR ends the watch on the first poll ahead of approval and comments`, async () => {
      const labelled = pr({ comments: page([FIRST]), latestOpinionatedReviews: APPROVAL, labels: page([label(name)]) });
      const result = await run([labelled]);
      assert.equal(result.output, `steward: ${name}`);
      assert.equal(result.minutes, 0);
    });
  }

  test("both PR Steward labels are reported and a label added between polls ends the watch", async () => {
    const labelled = pr({ comments: page([FIRST]), labels: page([label("bug"), label(WORKING), label(WATCHING)]) });
    const result = await run([...Array(3).fill(REQUEST), labelled]);
    assert.equal(result.output, `steward: ${WORKING}, ${WATCHING}`);
    assert.equal(result.minutes, 3);
  });

  test("a PR Steward label on a later labels page ends the watch", async () => {
    const firstPage = pr({ labels: page([label("bug")], 2, "label-cursor") });
    const tail = { data: { node: { labels: page([label(WATCHING)], 2) } } };
    const result = await run([firstPage, tail]);
    assert.equal(result.output, `steward: ${WATCHING}`);
    assert.deepEqual(result.requests[1].variables, { id: "PR", cursor: "label-cursor" });
    assert.match(result.requests[1].query, /on PullRequest \{ labels\(first: \d+, after: \$cursor\)/);
  });

  test("PR Steward labels match in any case and report lowercase sorted names", async () => {
    const labels = page([label("CLAUDE-PR-STEWARD-WATCHING"), label("bug"), label("Claude-PR-Steward-Is-Working")]);
    const result = await run([pr({ labels })]);
    assert.equal(result.output, `steward: ${WORKING}, ${WATCHING}`);
    assert.equal(result.minutes, 0);
  });

  for (const [state, overrides] of Object.entries({
    CLOSED: { state: "CLOSED" },
    approved: { latestOpinionatedReviews: APPROVAL },
  })) {
    for (const [read, labels] of Object.entries({
      "missing labels connection": undefined,
      "short labels page holding a PR Steward label": page([label(WATCHING)], 2),
    })) {
      test(`a ${read} on a ${state} PR fails the poll ahead of its outcome`, async () => {
        const result = await run(Array(5).fill(pr({ ...overrides, labels })));
        assert.equal(result.output, "error: five consecutive incomplete GitHub reads");
        assert.equal(result.minutes, 4);
      });
    }
  }

  test("a merged PR reports its state ahead of a PR Steward label", async () => {
    const result = await run([pr({ state: "MERGED", labels: page([label(WATCHING)]) })]);
    assert.equal(result.output, "closed: MERGED");
  });

  test("unrelated labels keep the existing comment and approval outcomes", async () => {
    const labels = page([
      label("claude-pr-steward"), label("Claude-PR-Steward-Watching-Old"), label("xclaude-pr-steward-is-working"),
      label("needs-review"),
    ]);
    const comments = await run(Array(6).fill(pr({ comments: page([FIRST]), labels })));
    assert.equal(comments.output, "comments: 1 (C1)");
    assert.equal(comments.minutes, 5);
    const approved = await run([pr({ latestOpinionatedReviews: APPROVAL, labels })]);
    assert.equal(approved.output, "approved: human approval");
  });

  test("five consecutive failed reads end with an error and a heartbeat on every iteration", async () => {
    const result = await run([null, null, null, null, null]);
    assert.equal(result.output, "error: five consecutive incomplete GitHub reads");
    assert.equal(result.minutes, 4);
  });

  test("a successful read resets the failure count", async () => {
    const result = await run([...Array(4).fill(null), pr(), ...Array(4).fill(null), MERGED]);
    assert.equal(result.output, "closed: MERGED");
    assert.equal(result.minutes, 9);
  });

  for (const [label, badPages] of Object.entries({
    "GraphQL errors alongside data": [{ ...REQUEST, errors: [{ message: "partial data" }] }],
    "missing review decision": [pr({ reviewDecision: undefined })],
    "missing connection": [pr({ reviews: undefined })],
    "missing nodes": [pr({ comments: { ...page([]), nodes: undefined } })],
    "missing page info": [pr({ reviews: { ...page([]), pageInfo: undefined } })],
    "missing reviewer type": [pr({ latestOpinionatedReviews: page([{ id: "R", state: "APPROVED", author: {} }]) })],
    "missing opinionated review author": [pr({ latestOpinionatedReviews: page([{ id: "R", state: "COMMENTED" }]) })],
    "missing comment body": [pr({ comments: page([{ id: "C", authorAssociation: "COLLABORATOR", author: { login: "reviewer", __typename: "User" } }]) })],
    "non-string comment body": [pr({ comments: page([{ id: "C", body: null, authorAssociation: "COLLABORATOR", author: { login: "reviewer", __typename: "User" } }]) })],
    "non-string body in resolved thread": [pr({ reviewThreads: page([thread(page([{ id: "C", body: null, authorAssociation: "OWNER", author: { login: "reviewer", __typename: "User" } }]), true)]) })],
    "missing comment author": [pr({ comments: page([{ id: "C", body: "Fix this", authorAssociation: "COLLABORATOR" }]) })],
    "string comment author": [pr({ comments: page([{ id: "C", body: "Fix this", authorAssociation: "COLLABORATOR", author: "reviewer" }]) })],
    "array comment author": [pr({ comments: page([{ id: "C", body: "Fix this", authorAssociation: "COLLABORATOR", author: [] }]) })],
    "missing resolved thread comment author": [pr({ reviewThreads: page([thread(page([{ id: "C", body: "Fix this", authorAssociation: "COLLABORATOR" }]), true)]) })],
    "missing comment authorAssociation": [pr({ comments: page([{ id: "C", body: "Fix this", author: { login: "reviewer", __typename: "User" } }]) })],
    "invalid comment authorAssociation": [pr({ comments: page([{ id: "C", body: "Fix this", authorAssociation: "ADMIN", author: { login: "reviewer", __typename: "User" } }]) })],
    "lowercase comment authorAssociation": [pr({ comments: page([{ id: "C", body: "Fix this", authorAssociation: "owner", author: { login: "reviewer", __typename: "User" } }]) })],
    "missing authorAssociation on null-author comment": [pr({ comments: page([{ id: "C", body: "Fix this", author: null }]) })],
    "invalid authorAssociation on blank PR-author review": [pr({ reviews: page([{ id: "R", body: "   ", authorAssociation: "ADMIN", author: { login: "writer", __typename: "User" } }]) })],
    "missing resolved thread comment authorAssociation": [pr({ reviewThreads: page([thread(page([{ id: "C", body: "Fix this", author: { login: "reviewer", __typename: "User" } }]), true)]) })],
    "invalid resolved thread comment authorAssociation": [pr({ reviewThreads: page([thread(page([{ id: "C", body: "Fix this", authorAssociation: "ADMIN", author: { login: "reviewer", __typename: "User" } }]), true)]) })],
    "missing comment author login": [pr({ comments: page([{ id: "C", body: "Fix this", authorAssociation: "COLLABORATOR", author: { __typename: "User" } }]) })],
    "empty comment author login": [pr({ comments: page([{ id: "C", body: "Fix this", authorAssociation: "COLLABORATOR", author: { login: "", __typename: "User" } }]) })],
    "missing comment author type": [pr({ comments: page([{ id: "C", body: "Fix this", authorAssociation: "COLLABORATOR", author: { login: "reviewer" } }]) })],
    "empty comment author type": [pr({ comments: page([{ id: "C", body: "Fix this", authorAssociation: "COLLABORATOR", author: { login: "reviewer", __typename: "" } }]) })],
    "missing resolved thread comment author type": [pr({ reviewThreads: page([thread(page([{ id: "C", body: "Fix this", authorAssociation: "COLLABORATOR", author: { login: "reviewer" } }]), true)]) })],
    "missing authorAssociation on continuation page": [pr({ comments: page([FIRST], 2, "next") }), { data: { node: { comments: page([{ id: "C2", body: "Fix this", author: { login: "reviewer", __typename: "User" } }], 2) } } }],
    "missing labels connection": [pr({ labels: undefined })],
    "missing label name": [pr({ labels: page([{ id: "L" }]) })],
    "empty label name": [pr({ labels: page([{ id: "L", name: "" }]) })],
    "short final labels page": [pr({ labels: page([{ id: "L", name: "bug" }], 2) })],
    "failed labels continuation": [pr({ labels: page([{ id: "L", name: "bug" }], 2, "next") }), null],
    "short final page": [pr({ comments: page([FIRST], 2) })],
    "missing required cursor": [pr({ reviews: { ...page([SECOND], 2), pageInfo: { hasNextPage: true, endCursor: null } } })],
    "failed continuation": [pr({ comments: page([FIRST], 2, "next") }), null],
    "overlapping pages": [pr({ comments: page([FIRST], 2, "next") }), { data: { node: { comments: page([FIRST], 2) } } }],
    "repeated cursor": [pr({ comments: page([FIRST], 3, "next") }), { data: { node: { comments: page([SECOND], 3, "next") } } }],
  })) {
    test(`${label} fails the poll without carrying forward observations or quiet time`, async () => {
      const [result, failed] = await Promise.all([
        run([...Array(4).fill(REQUEST), ...badPages, ...Array(6).fill(REQUEST)]),
        await run(Array.from({ length: 5 }, () => badPages).flat()),
      ]);
      assert.equal(result.output, "comments: 1 (C1)");
      assert.equal(result.minutes, 10);
      assert.equal(failed.output, "error: five consecutive incomplete GitHub reads");
      assert.equal(failed.minutes, 4);
    });
  }

  test("a poll that reads several pages counts once toward the restart bound", async () => {
    const firstPage = pr({ labels: page([label("bug")], 2, "label-cursor") });
    const tail = { data: { node: { labels: page([label("needs-review")], 2) } } };
    const result = await run([...Array.from({ length: RESTART_POLLS }, () => [firstPage, tail]).flat(), MERGED], [], { program: SHORT_RESTART });
    assert.equal(result.output, "restart: 90 polls");
    assert.equal(result.minutes, RESTART_POLLS - 1);
    assert.equal(result.requests.length, RESTART_POLLS * 2);
  });

  test("pending comments not yet due at the restart bound give way to the restart", async () => {
    const result = await run([...Array(RESTART_POLLS - 5).fill(pr()), ...Array(5).fill(REQUEST), MERGED], [], { program: SHORT_RESTART });
    assert.equal(result.output, "restart: 90 polls");
    assert.equal(result.minutes, RESTART_POLLS - 1);
    assert.equal(result.requests.length, RESTART_POLLS);
  });

  test("failed polls count toward the restart bound", async () => {
    const result = await run([...Array(4).fill(null), pr(), null, pr(), MERGED], [], { program: SHORT_RESTART });
    assert.equal(result.output, "restart: 90 polls");
    assert.equal(result.minutes, RESTART_POLLS - 1);
    assert.equal(result.requests.length, RESTART_POLLS);
  });

  function failedPolls(first: number, last: number) {
    return [...Array(first - 1).fill(pr()), ...Array(last - first + 1).fill(null), pr(), MERGED];
  }

  for (const [first, last] of [[RESTART_POLLS - 3, RESTART_POLLS + 1], [RESTART_POLLS, RESTART_POLLS + 4]] as const) {
    test(`failed polls ${first} to ${last} end with the five-failure error instead of a restart`, async () => {
      const result = await run(failedPolls(first, last), [], { program: SHORT_RESTART });
      assert.equal(result.output, "error: five consecutive incomplete GitHub reads");
      assert.equal(result.minutes, last - 1);
      assert.equal(result.requests.length, last);
    });
  }

  for (const [first, last] of [[RESTART_POLLS - 2, RESTART_POLLS], [RESTART_POLLS, RESTART_POLLS + 3]] as const) {
    test(`a successful poll after failed polls ${first} to ${last} prints the restart`, async () => {
      const result = await run(failedPolls(first, last), [], { program: SHORT_RESTART });
      assert.equal(result.output, "restart: 90 polls");
      assert.equal(result.minutes, last);
      assert.equal(result.requests.length, last + 1);
    });
  }

  for (const [outcome, last] of Object.entries({
    "comments: 1 (C1)": Array(6).fill(REQUEST),
    "closed: CLOSED": [CLOSED],
    "approved: human approval": [pr({ latestOpinionatedReviews: APPROVAL })],
    [`steward: ${WATCHING}`]: [pr({ labels: page([label(WATCHING)]) })],
    "error: five consecutive incomplete GitHub reads": Array(5).fill(null),
  })) {
    test(`the ${outcome.split(":")[0]} result due at the restart bound wins over the restart`, async () => {
      const result = await run([...Array(RESTART_POLLS - last.length).fill(pr()), ...last, MERGED], [], { program: SHORT_RESTART });
      assert.equal(result.output, outcome);
      assert.equal(result.minutes, RESTART_POLLS - 1);
      assert.equal(result.requests.length, RESTART_POLLS);
    });
  }

  for (const [when, stopAt, polls] of [
    ["before launch", 0, 0],
    ["at the end of a wait", 60, 1],
    ["ten seconds into a wait", 70, 2],
  ] as const) {
    test(`a stop file created ${when} ends the watch before the next read and its approval`, async () => {
      const result = await run([...Array(polls).fill(pr()), pr({ latestOpinionatedReviews: APPROVAL })], [], { stopAt });
      assert.equal(result.output, "stopped: call-off");
      assert.equal(result.seconds, stopAt);
      assert.equal(result.requests.length, polls);
    });
  }

  test("hung reads that ignore SIGTERM are killed at the two-minute read timeout and fail their polls", async () => {
    assert.equal(Number(PROGRAM.match(/\btimeout: ([\d_]+)/)?.[1].replaceAll("_", "")), 2 * 60 * 1000);
    const program = PROGRAM.replace(/\btimeout: [\d_]+/, "timeout: 300");
    assert.notEqual(program, PROGRAM);
    const result = await run(Array(5).fill(HANG), [], { program });
    assert.equal(result.output, "error: five consecutive incomplete GitHub reads");
    assert.equal(result.minutes, 4);
    assert.equal(result.requests.length, 5);
  });

  test("a launch without a stop path fails before reading GitHub", async () => {
    const dir = mkdtempSync(join(tmpdir(), "address-pr-loop-"));
    try {
      const { STOP, ...env } = environment(dir);
      const result = await execSh(PROGRAM, dir, env);
      assert.ifError(result.error);
      assert.notEqual(result.status, 0);
      assert.match(result.stderr, /Missing stop path/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
