# Rules for this repository

People and agents follow the same ones.

- `packages/core` never prints, prompts or serves. It emits events and awaits a review.
- `packages/core/src/state.ts` runs in the browser. Import only types there.
- Every path that comes from a model goes through `Workspace`. Never call `fs` with it directly.
- The model never supplies any part of a command that gets executed.
- What is checked, shown and committed must be the same git tree. Do not re-read the checkout after `snapshot()`.
- Conversation history sent to a model is append-only.
- Tests use real git repositories. The only thing that is faked is the model.
- A change to a safety rule needs a test that fails without it.
- Run `pnpm check` before you finish.
