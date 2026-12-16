# Agent instructions

## Git

- Always commit on `main`, unless I explicitly say otherwise. Don't create a branch for the work.
- One commit per plan milestone, when its checks pass.

## Project

- A TypeScript IL interpreter; see `.alta/plans/` (start with the roadmap) for the design.
- The .NET version and platform are pinned in `tools/pinned.json`. Change them only as a deliberate task.
- `npm run typecheck`, `npm run lint` and `npm test` must pass.
