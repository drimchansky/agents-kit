# `scripts/commit-scan.ts`

Scans the staged change for `commit` step 2. It reports credential file names, secret-looking lines, debug lines and every staged path. Reading and confirming each match remains with the caller; this script changes nothing.

```
node <kit-root>/scripts/commit-scan.ts [--require-clean]
```

Run it at the root of the checkout whose index it scans. `--require-clean` changes only the exit status. It needs `git`, `bash`, `awk` and `tr` on `PATH`.

## Output

stdout holds the lines below, and never the content of an added line:

- `coverage <status>\t<path>`, with a tab at `\t`: a staged path and its Git status letter. Every staged path has one. A rename gives a deletion and an addition.
- `credential file <path>`: an added or modified path whose name suggests a credential. A `.env` name ending in `.example`, `.sample` or `.template` gets no such line. Its added lines are still scanned.
- `secret <file> <line>`: an added line that looks like a credential, at its line in the staged file.
- `debug <file> <line>`: an added line that looks like a debug statement or commented-out code.

Git quotes a path that holds a double quote, a backslash or a control character such as a tab or newline. The scan prints that quoted form. Other paths, including those with spaces or non-ASCII characters, appear unquoted.

## Exit status

- 0: the scan completed, with or without matches. A reader that closes its pipe early, or a stdout closed before the start, loses lines without changing the status.
- 1: only with `--require-clean`, a completed scan with at least one match.
- 2: the scan did not complete, or its result could not be written. Causes are any other argument, a failed Git read, a missing `bash`, `git`, `awk` or `tr`, a failed scan program, or a failed or short write to stdout. stderr gives the reason on a `[commit-scan]` line. stdout stays empty, except that a short write leaves part of the result there.

Node exits with its own status, which can be 1, when it cannot load the script.
