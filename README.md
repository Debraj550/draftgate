# DraftGate

[![CI](https://github.com/Debraj550/draftgate/actions/workflows/ci.yml/badge.svg)](https://github.com/Debraj550/draftgate/actions/workflows/ci.yml)

An AI agent drafts a code change. Your checks test it. Failures go back to the agent. When everything passes, you see the diff, and **nothing reaches your branches until you approve it**.

**[Watch a recorded run](https://debraj550.github.io/draftgate/)** in the review screen. No sign-in or API key needed.

![The review screen: on the left, what the agent did and a check that failed on its first draft. On the right, the diff with buttons to approve, ask for changes or reject](docs/review.png)

```
you ──task──▶ agent ──edits──▶ private checkout ──▶ your checks ──pass──▶ your review ──approve──▶ new branch
                ▲                                       │                     │
                └───────────────── failures ────────────┴──── your notes ─────┘
```

## Why

An agent told to "make the tests pass" has easier options than fixing the code. It can delete a test, loosen a lint rule, or hide a file from git. DraftGate assumes that will happen and is built around it:

| The shortcut | What stops it |
|---|---|
| Edit the checks, the rules or CI | Those files are read-only to the agent, and settings are read from the last commit |
| Skip or weaken a test | Pointed out to the reviewer, with the line |
| Put a fix in an ignored file, so checks pass but the diff is incomplete | Writes to ignored files are refused |
| Have a check change files after they were tested | Checks, review and commit all use one immutable git tree |
| Get approval for one version and commit another | An approval names the exact tree it is for |
| Hide code with invisible characters | Pointed out to the reviewer |
| Write outside the project through `..` or a link | Every path is resolved and checked first |
| Run a command | The agent has no shell. It can list, read, search, edit and write files |

## Try it

You need Node 24, pnpm and git.

```bash
git clone https://github.com/Debraj550/draftgate && cd draftgate
pnpm install
pnpm demo         # scripted agent, real everything else, review in the terminal
pnpm demo --ui    # the same, review in the browser
```

### On your own project

```bash
pnpm build
node packages/cli/dist/main.js init --repo ../my-app
```

Edit the new `draftgate.json` so the checks match your project, write your conventions in `AGENTS.md`, and commit both. Then sign in to Claude and start a run:

```bash
ant auth login   # or set ANTHROPIC_API_KEY, ant CLI: https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart
node packages/cli/dist/main.js run "Add a colour filter to the style list" --repo ../my-app --ui
```

This calls the Claude API, which costs money. `limits` in `draftgate.json` caps the attempts, turns and tokens of each run. The default model is Claude Opus 5.6, which requires 30-day data retention. Use `--model` for another one.

## What it does not do

- **It is not a security sandbox.** The checkout is separate, but your checks run code the agent wrote, as you, on your computer. For a repository or task you do not trust, run DraftGate in a container.
- It does not judge whether the change is a good idea. That is your part.
- It does not push, merge, or touch the branch you are on.

## How it is built

An Nx monorepo in strict TypeScript.

| Project | What is in it |
|---|---|
| [`packages/core`](packages/core) | The engine: private checkout, tools, checks, limits and the loop. Start with [`run.ts`](packages/core/src/run.ts) |
| [`packages/cli`](packages/cli) | The command line, and the local server behind `--ui` |
| [`apps/web`](apps/web) | The React review screen, also published as the recorded demo |

Everything that happens is one stream of events. The terminal, the browser, the tests and the demo are all built from it. [docs/architecture.md](docs/architecture.md) explains the decisions and what was given up for them.

`pnpm check` runs lint, types, tests and builds. The engine's tests use real git repositories and only fake the model. In pull requests, Nx runs just the projects a change affects.

## Status

The engine, command line and review screen are tested on Windows and Linux with a scripted agent. The Claude adapter is tested against a stand-in for the SDK, not yet in a long run against the live API.

Most of this code was written by an AI agent (Claude Code), working to the rules in [AGENTS.md](AGENTS.md).

MIT licensed.
