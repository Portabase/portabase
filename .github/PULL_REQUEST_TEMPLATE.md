<!--
Title: Conventional Commit form, one clear sentence that says what changes,
for example "fix(database): refuse Db2 and Supabase sources on agents older than 1.29.0".
Write for a reviewer who has not seen the work. Remove the sections that do not apply.
-->

## Summary

<!-- What changes and why, in two or three plain sentences. Link the issue: Closes #123. -->

## Changes

-

## Before / after

<!-- Behaviour, output or screenshots before and after. For a bug: how it was reproduced. -->

| Before | After |
|---|---|
|  |  |

## Risk

<!-- What could break, who is affected (new installs, upgrades, older agents), how to roll back. -->

## How it was checked

- [ ] `pnpm exec tsc --noEmit`: no more errors than on `dev`
- [ ] `pnpm lint`: no more errors than on `dev`
- [ ] Migration generated with `pnpm db:generate` (schema changes only)
- [ ] End-to-end tests added or updated in [Portabase/e2e-tests](https://github.com/Portabase/e2e-tests) (user flows only)
- [ ] Tested manually: <!-- what, where -->

## Cross-repo impact

<!-- Changes needed in other Portabase repositories (dashboard, agent, CLI, documentation, e2e-tests), with links to their pull requests. Write "None" if there are none. -->

## AI assistance

<!-- Mandatory. Tick one. -->

- [ ] No AI assistance
- [ ] AI-assisted: <!-- tool and model, and what it did: code, tests, documentation, review, this description -->

## Checklist

- [ ] The title follows Conventional Commits and says what changes
- [ ] The pull request targets `dev`
- [ ] Documentation updated (EN + FR), or the page change described under "Cross-repo impact", if user-visible behaviour changed
- [ ] A feature that needs a newer agent is gated in `src/features/agents/utils/version.ts` (form and server)
- [ ] New `app/api/` routes are listed in `src/lib/route-patterns.ts`
- [ ] State-changing server actions declare their audit metadata
- [ ] I reviewed every change, including the parts written by an AI
