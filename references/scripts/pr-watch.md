# `scripts/pr-watch.ts`

Waits for a PR to change without the model. It reads GitHub once a minute and ends with one line.

```sh
node <kit-root>/scripts/pr-watch.ts <review|checks|push> <PR-URL> --head <full-sha> --names <<'NAMES'
{"ignored":[],"failing":[]}
NAMES
```

`--head` is the commit you wait on. Write exact check names into the two lists as JSON strings on one line. Drop `--names` and its input when both are empty, and always for `review`.

- **Claude Code:** set `Bash`'s `timeout` to 7200000, because an unattended session otherwise stops the command after 30 minutes.
- **Codex:** launch it with `tty:true`, because only a terminal session takes the `write_stdin` `\u0003` that stops it.

| Outcome | Modes | Meaning |
|---|---|---|
| `moved: <sha>` | `review`, `checks` | The PR has a new head |
| `closed: <state>` | `review`, `push` | The PR is not open |
| `settled` | `checks` | No check outside `ignored` is pending, or GitHub gave no check list |
| `pending` | `checks` | 30 minutes passed |
| `queued: <continuation> <names>` | `checks` | Every pending check outside `ignored` has stayed queued for ten minutes. `<names>` lists them |
| `updated: <sha>` | `push` | A new head stood for five minutes |
| `cleared: <sha>` | `push` | No check outside `ignored` is pending, and each one in `failing` passed or is gone |
| `error: <reason>` | `push` | Five head reads in a row failed |
| `waiting: <continuation>` | `review`, `push` | 55 minutes passed |

A `<continuation>` means that the wait is not over. Run the same command again with `--resume <continuation>` added. It keeps the original deadline and reports a queue only once.

Exit 0 comes with exactly one outcome. Exit 2 means invalid input or an unexpected failure, named on stderr.
