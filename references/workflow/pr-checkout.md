# PR Checkout Safeguards

## Hook-free checkout

Apply this rule to every Git command checking out or updating a PR's code in a checkout.
Also apply it to every `git fetch` run in a checkout that holds a PR's code.
In the checkout where the command runs, read configured hooks with `git config --get-regexp '^hook\..*\.event$'`.
Extract each hook name between `hook.` and `.event` from the returned keys, regardless of its event.
Pass `-c core.hooksPath=/dev/null -c core.fsmonitor=false` and `-c hook.<name>.enabled=false` for every listed name to that Git command.
No output with exit status 1 means no configured hooks; pass only `-c core.hooksPath=/dev/null -c core.fsmonitor=false`.
In the same checkout, list configured filter drivers with `git config --get-regexp '^filter\..*\.(clean|smudge|process)$'`.
Extract each distinct driver name `<d>` between `filter.` and the final `.clean`, `.smudge`, or `.process` of the returned keys.
For every listed driver, also pass `-c filter.<d>.smudge= -c filter.<d>.process= -c filter.<d>.required=false` to that Git command.
No output with exit status 1 means no configured drivers; pass no filter flags.
For a `git worktree add`, run the add with `--no-checkout`, passing the hook flags listed in the caller's checkout.
Then list hooks and filter drivers again with the same patterns, reading the new worktree's configuration through `git -C <path> config --get-regexp`.
Populate the worktree with `git -C <path> reset --hard --no-recurse-submodules`, passing `-c core.sparseCheckout=false` and the flags that second listing produced.
Send the fetch, the add, and the populate step as separate commands, so a refusal names the step it stopped.
A caller taking this rule without its filter flags still disables hooks this way and keeps filter drivers enabled.
That caller's populate step still passes `-c core.sparseCheckout=false`.

Carry the flags in a shell array and expand it as `"${flags[@]:?}"`, because zsh passes an unquoted string variable to Git as one word:

```bash
flags=(-c core.hooksPath=/dev/null -c core.fsmonitor=false)
git "${flags[@]:?}" fetch --refmap= --no-tags <pr-remote> <ref> && git "${flags[@]:?}" rev-parse 'FETCH_HEAD^{commit}'
```

Define `flags` in every command that uses it, because separate shell calls share no variables.
Keep the `:?`, because bash otherwise drops an unset array silently and Git runs with hooks enabled.
Add each further flag as its own array elements.
Join a `FETCH_HEAD` read to its fetch with `&&`, because a fetch that never started, or another session's fetch in the same checkout, can leave a different commit there.
Joining narrows the second case without closing it.
Write a revision before a colon as `${sha}:<path>`, because zsh can read the text after a bare `$sha:` as a modifier.

## PR checkout

Apply this rule to every Git command and file-tool read or search in a checkout that holds a PR's code under review.
Those checkouts are the PR-form review worktree (`../../skills/review-code/SKILL.md` § *Setup*) and `review-pr-loop`'s checkout (`../../skills/review-pr-loop/SKILL.md` § *Setup*).
The rule binds the session, delegated reviewers and verifiers, and the `-x` probe.
It also covers a `git worktree remove` of either checkout run without `--force`.
In the checkout where the command runs, list configured hooks and read the listing as in § *Hook-free checkout*.
Pass `-c core.fsmonitor=false -c core.hooksPath=/dev/null` and `-c hook.<name>.enabled=false` for every listed name to each such command.
Carry them in a shell array, as § *Hook-free checkout* shows.
A delegated reviewer or verifier takes them from its packet's `git flags:` line instead of listing hooks again, so every agent in one checkout passes the same flags.
When the packet lacks that line, it lists the hooks as above, because an older session may have built the packet.
Every `git diff`, `git log`, `git show`, and `git blame` run there also passes `--no-ext-diff --no-textconv`.
Its read gate lets a file tool read a path only when `git ls-tree <head-sha> -- <path>` lists it with mode `100644` or `100755`.
Read the file at the path that listing prints.
Read any other file with `git show <head-sha>:<path>`.
Resolve a symlink (mode `120000`) on the path relative to the link's directory, whether it is the path itself or an ancestor directory.
An ancestor link leaves the path unlisted, so list each ancestor directory to find it.
Check the resolved path the same way.
Its search gate lets a Grep, Glob, or `rg` call take a path only when `git ls-tree <head-sha> -- <path>` lists it with mode `040000`, `100644`, or `100755`.
The checkout root passes the search gate without a listing.
Search at the path that listing prints.
Never follow a link out of the reviewed tree.
In the PR-form review worktree, Git commands read only commits and stored objects.
Examples are `git show <head-sha>:<path>`, `git diff <merge-base> <head-sha>`, `git log`, `git blame <head-sha> -- <path>`, `git rev-parse`, and `git merge-base`.
No Git command there reads or refreshes the working tree or index, such as `git status`, a `git diff` naming fewer than two revisions, or `git blame` without a revision.
Read and search files there with file tools wherever the read and search gates allow.
Committed symlinks there check out as plain files holding the link target.
Each still lists with mode `120000` in `git ls-tree <head-sha> -- <path>`, so the read gate resolves it relative to the link's directory.
Treat their text as the target path, not file content, in reads and searches alike.
A review in that worktree records `Divergence` as `None`.

The PR checkout lines in `./probe-shape-cold-review.md` copy this section and § *Hook-free checkout*'s array rule, a sanctioned copy per `references/maintenance/repository.md` § *Consumer lists*.
