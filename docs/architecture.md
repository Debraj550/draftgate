# Architecture

## One run

1. **Open.** `Workspace` adds a detached git worktree in a temporary folder, at your last commit. Uncommitted work is not included.
2. **Configure.** `draftgate.json` and the rules files are read from that commit, not from disk. Setup commands run once.
3. **Draft.** The model calls tools until it stops asking for them.
4. **Snapshot.** `git write-tree` turns the files into one immutable hash.
5. **Check.** Each configured command runs. Then the checkout is reset to the snapshot, which undoes anything the checks wrote.
6. **Fix.** If a check failed, its output goes back to the model and step 3 starts again, up to `limits.attempts`.
7. **Review.** The diff between the starting tree and the snapshot goes to a person, with flags. They approve, reject, or send a note, which goes back to step 3.
8. **Commit.** `git commit-tree` makes a commit from the approved hash, on a new `draftgate/<id>` branch. The worktree is deleted whatever happened.

## Decisions

### A git tree is the unit of trust

The obvious design is to run checks, then `git add -A && git commit`. But checks run code the agent wrote, and that code can change files after the check that looked at them. What you reviewed and what gets committed could then differ.

So a tree hash is taken before the checks, and everything after refers to it. The diff is made from it, an approval has to name it, and the commit is created from it without reading the checkout again.

**Cost:** commit hooks do not run on the approved commit. They will on your merge, if you use them there.

### The agent has five file tools and no shell

A shell would let it run tests itself and move faster. It would also make every other rule here advisory. With named tools, each path passes through one function that can refuse it, and the log says what happened in words.

**Cost:** more turns, because the agent only learns about failures when it finishes a draft. It also cannot install a package.

### Protected files, and flags for the rest

Some things are never right for an agent to change during a run: its rules, its checks, CI, `.gitignore`. Those are blocked.

Others usually are fine but sometimes a shortcut, such as fewer assertions in a test. Blocking them would stop honest refactoring, so they are flagged for the reviewer. The flags are simple text rules. They will miss things and sometimes be wrong, which is why they inform a person and decide nothing.

### Ignored files cannot be written

If the agent could write `dist/fix.js`, checks might pass because of a file that never appears in the diff. Setup commands still can, so `node_modules` works.

### Events are the only output

The engine never prints. It emits events and awaits one function, `review`. That made the browser UI a second consumer instead of a second code path, lets a page opened late catch up by replaying, and means the demo is a real run saved to a file.

### The review server treats other websites as hostile

Any site you visit can send requests to `127.0.0.1`. Approving code through one would be bad, so the server checks the `Host` header against DNS rebinding and needs a random token on each call. The token is in the part of the link after `#`, which browsers do not send or log.

### History is append-only

Each turn resends the conversation. Never editing earlier turns keeps the prompt cache valid, which is most of the cost of a long run, and keeps the model's reasoning blocks acceptable to the API. A tool call is only run when the model stopped in order to call it. After any other stop it may be cut off halfway.

## Known limits

- Checks run with your permissions. See the README.
- The model's context can fill up in a very large task. The token limit ends the run, and nothing is summarised to make room.
- Submodules are not checked out.
- One run handles one task at a time.
