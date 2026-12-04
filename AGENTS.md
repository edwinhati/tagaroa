# tagaroa

Bun + Turborepo monorepo. Workspaces: `apps/*`, `domains/*`, `packages/*`, `servers/*`.
`CLAUDE.md` is a symlink to this file: edit `AGENTS.md`.

## Agent skills

### Issue tracker

Issues live in Multica (IDs like `ISSUE-12`), managed with the `multica` CLI; PRs stay on GitHub. See `docs/agents/issue-tracker.md`, and `docs/agents/multica.md` for the workflow and PR linking. Always put the issue ID in the branch name and the PR title (e.g. `agent/mika/issue-12-…`, `ISSUE-12: …`); without it the PR isn't linked and the issue never closes on merge. Merge PRs with squash and merge only (`gh pr merge --squash`).

### Triage labels

Default vocabulary: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Multi-context: a root `CONTEXT-MAP.md` names every workspace; a workspace has its own `CONTEXT.md` once it has terms to record. See `docs/agents/domain.md`.

### Changesets

Include a changeset for user-visible changes. Read `.changeset/README.md` before
recording changes or preparing a release.

### Dependencies

A dependency more than one workspace uses is pinned once, in the root `package.json` under `workspaces.catalog`, and each workspace names it as `"catalog:"`: bump it there. `engines.bun` is the Bun version for local installs and CI; the Docker images and `devEngines` must use the same one, and `bun run check:infra` fails when they drift.

### CI

The Development workflow (Build → Test, plus Migrations, which refuses an edited or removed migration under `servers/core/drizzle` and a new one that is not additive (an `UPDATE` of existing rows, a `MERGE` that updates or deletes them, a changed column and a move to another schema are not) unless it carries `-- migration-guard: allow <reason>`; see `scripts/ci/check-migrations.sh` and `scripts/ci/gates.sh`) runs on GitHub for every pull request. The repo's visibility changes. While it is public, a ruleset on `main` blocks a merge until Build, Migrations and each `Test (<browser>)` pass, so renaming one of those jobs means renaming it in the ruleset too; its required checks match by name. While it is private, GitHub Free enforces no ruleset, so check that every Development job passed before merging. A private repo's hosted runners draw on 2,000 Actions minutes a month, and a merged pull request uses about 85 of them (Development on the pull request, then on `main` with the dev deploy), so push when the change is ready rather than to see what CI says, and don't re-run jobs that failed for a reason a push will fix. Every job runs on GitHub-hosted runners; never register a self-hosted runner, since on a public repo a pull request could schedule onto it. Before pushing code, run what your change can break: `bun run lint`, `bun run format`, `bun run check-types`, `bun run boundaries`, `bun run knip`, `bun run test` and `bun run build` (Build also runs `bun run check:changesets` on the pull request, so commit the changeset too), plus `bun run check:infra` (shellcheck, actionlint, the `*.test.sh` self-tests in `infra/`, `scripts/` and `scripts/ci/` except `infra/deploy/images.test.sh` and `infra/deploy/browsers.test.sh`, which need built images and Docker and run by hand, and `scripts/with-live.test.mjs`, `scripts/live-bridge.test.mjs` and `scripts/ci/check-migrations.test.mjs`) when you touch infra, scripts or workflows. `check:infra` only sees files git tracks, so `git add` a new script or `*.test.sh` before running it. Integration tests and every browser project run on the PR, except the suites `scripts/ci/qa-scope.sh` finds the change cannot reach; when the change can affect them, `bun run test:integration` and the chromium e2e suites give faster feedback locally (see the `local-ci` skill). Both run `docker compose up` for Postgres even when `TEST_DATABASE_URL` is set: where that container was moved off 5432, set `POSTGRES_PORT` on every run, or compose recreates it on 5432 and stops the database (`README.md`, "Checks"). Running Development's `build` job in a container with local-ci is optional: `bunx run-local-ci run --quiet -w .github/workflows/development.yml --pause-on-failure`; its `test` job always pauses at `test:integration` there, so abort it, and never run another workflow with local-ci. If a check fails on the PR, fix and push until it passes; don't report the work as done before then. Skip the local checks for changes that only touch `**.md` or `docs/**`. In a check script, put a command's output in a variable before looping over it: bash drops the exit status of a command inside `< <(…)` or `<<< "$(…)"`, so a failed `git diff` or `turbo ls` reads as "nothing changed" and the check passes.

## Frontend apps

Every front end under `apps/` and `domains/` runs its dev server through the shared wrapper, so
impeccable live is attached in plain `bun dev`:

```json
"dev": "node ../../scripts/with-live.mjs vite dev",
"dev:plain": "IMPECCABLE_LIVE=0 vite dev"
```

`scripts/with-live.mjs` boots the live helper, writes a default
`.impeccable/live/config.json` when the app doesn't have one yet (TanStack Start
and plain-Vite shells are recognised), then runs the dev command and strips the
injected script again on exit. A new frontend needs the two script lines and
nothing else — the helper itself lives in the untracked `.agents/skills/impeccable`,
which the wrapper reads through `.claude/skills/impeccable` (a symlink to it; a fresh
worktree has neither), so a machine without that skill installed just prints `impeccable live
unavailable` and runs Vite plainly.

**The injection is a working-tree thing and must never be staged.** While `bun
dev` runs, every app's `src/routes/__root.tsx` carries an
`import ImpeccableLiveRoot` plus its JSX block, and the component it points at is
gitignored — so a commit taken mid-session is a tree that cannot build. The
`scripts/check-live-staged.sh` guard refuses such a commit through hk, in a renamed
route too; the root `prepare` script runs `hk install`. See `docs/agents/git-hooks.md` for setup.

Each running frontend gets its own Live helper port, so `turbo run dev` can
attach Live to several apps at once. A Live session still belongs to one app;
open that app's route before selecting elements.

`scripts/live-bridge.mjs` routes Live actions to a local coding agent and, when
`ttyd` and `tmux` are installed, shows that agent in a writable terminal. Both
answer this machine only: the bridge refuses non-loopback clients and foreign
`Host`/`Origin` headers, and ttyd binds `127.0.0.1` with its origin check on.
Keep it that way; the terminal is a shell as you, and it must end with its
connection, even one that fails before `ttyd` is listening. A `ttyd` that dies ends the
terminal and fails the running action, never the connection. Once the person disconnects,
nothing may write `.impeccable/bridge.json` again (`connection.stop`), or the next bridge
reconnects their agent. It outlives the agent
running in it, so an exited agent can be reported and started again. Name its tmux session
exactly (`exact()`, `=<name>:`): a bare `-t` falls back to any session whose name
starts the same, which is another bridge's. What Live prints is parsed as JSON and has no
size limit, so `command()` must keep all of it; only an agent's mirrored output is cut. Its tests that need `ttyd`
and `tmux` skip without them, and fail in a sandbox that blocks tmux's socket: run
those outside it.

Offline, react-query holds a mutation back and runs it later, reading the form or props
as they are by then. Set `networkMode: "always"` on a mutation whose dialog cannot close
while it is pending, or whose `mutationFn` reads a form's state, so it fails at once
instead. To let one wait, pass its values to `mutate()` and key its component by the
record it belongs to.

A save that closes its own dialog closes it from the `onSuccess` passed to `mutate()` or
`mutateAsync()`, which is skipped once that dialog is gone. The mutation's own `onSuccess`
still runs then, and would close whichever dialog was opened next, losing its edits or its
password. This works only where closing the dialog unmounts the component that holds the
mutation. Where that component stays mounted (it renders `<Dialog open={open}>` itself, or a
page holds one confirmation for many rows), either refuse to close while the mutation is
pending (`IdentityRoleDialog`, `OperationDialog`) or disable whatever opens the next dialog
until it settles (`suppressions.tsx`, and `CreateTeam`, whose save may wait offline after
its dialog closes).

A dialog that will show a password once must not close while its request runs. Give the
mutation a `mutationKey` and ask `queryClient.isMutating()` in the close handler: a rendered
`isPending` can be one Escape too late (`RecoveryApproval`, `ResetPasswordDialog`).

A password shown once must outlive the reads around it. Put its dialog outside what
the page reads (`RecoveryApproval`), or, where the dialog sits inside the read of the
person, spread `useReissueHold().reads` into that query and keep the page on screen
while `held`, and stop a read already running with `stopPageReads` in the mutation's
`onMutate` (`apps/admin/src/lib/people.ts`). Otherwise the page is read again, and a read
that fails, or no longer has the person, takes the only copy of the password with it.

A server-paged table in `apps/admin` reads its URL with `useCollectionSearch` and calls
`useLastPage` with its query and total pages. Otherwise a page past the end shows the
empty message, as if there were no rows at all. The server must give every row one fixed place: end the
sort in a unique column (`docs/agents/api.md`, "Collections"), or rows that tie repeat on one
page and go missing from another.

UI implementation routes through skills: `animate` for new motion,
`fixing-motion-performance` for janky motion, `better-accessibility` for keyboard, focus and
ARIA work (dropdowns, menus, dialogs, custom widgets), `shadcn` for adding or changing `packages/ui` components. Load the matching skill
before writing the code. The `shadcn` skill runs `npx` as it loads, which `devEngines` (Bun only) refuses
here: if it fails to load, use `bunx --bun shadcn@latest` (`docs/agents/design-system.md`).

`hallmark` is for new marketing sites and standalone pages only. Product screens in `apps/` and `domains/` are built from `@repo/ui` and the Tagaroa design system (`docs/agents/design-system.md`), so never use `hallmark` there unless the user names it.

After changing a skill's description or this routing, run `bun run eval:skills [runs] [filter]`. It asks `claude -p` each prompt in `scripts/skill-eval.golden.json` and fails when a prompt doesn't pick its expected skill. It spends model usage, so it never runs in CI.

## Architecture notes

Read the matching file before working in that area; they are not loaded automatically.

- `docs/agents/design-system.md`: the Tagaroa design system artifact, the `@repo/ui` import map, and where product styling lives. Read before building a screen from a design, or before editing anything under `packages/ui`.
- `docs/agents/workspace-domains.md`: the workspace shell, microfrontends proxy, ports, and how to add a domain front end. Read before adding or changing a front end under `apps/` or `domains/`, `apps/workspace/microfrontends.json`, or `packages/shell`.
- `docs/agents/administration.md`: identity vs domain administration, `AccessControlModule`, and what is built. Read before touching `apps/admin`, `servers/core` access-control or directory code, or admission/role logic in `packages/shell`.
- `docs/agents/api.md`: `servers/core` HTTP conventions: envelope, collections, status codes, request validation with Zod, and where a NUL is refused. Read before adding or changing an endpoint.
- `docs/agents/authorization.md`: the policy every Nest route declares (`@Roles`, `@RequiresPermission`, `@SessionOnly`, `@AllowAnonymous`), the tests a business operation needs, what a Better Auth hook may trust, and the row limit and expired sessions in what Better Auth reads. Read before adding or changing an endpoint or a hook in `request-policy.ts`, and before upgrading Better Auth.
- `docs/agents/bun-playwright-testing.md`: the browser suites' setup, and `docs/qa/exploration.md` for agent-driven exploration. Read before adding or changing a Playwright or exploration test.
- `docs/agents/multica.md`: how coding agents run against this repo through Multica: agents, workflow, PR linking. Read before changing an agent skill.

<!-- BEGIN:turborepo-agent-rules -->

# This is NOT the Turborepo you know

Turborepo configuration, task behavior, and CLI commands can vary between installed versions and may differ from your training data. Resolve the `turbo` package from this file's directory or relevant workspace; in monorepos, it may not be visible from the repository root. For example, run `node -p "require.resolve('turbo/package.json')"` from a workspace that depends on `turbo`.

Read `docs/README.md` inside that installed package first, then read the relevant pages from its `docs/` directory before changing Turborepo configuration or commands. Heed deprecation notices. These bundled docs match the installed package version and are available without network access.

This block is written and re-added by `turbo` before repository-scoped commands when an AI agent is detected. In the Turborepo source repository, its template is defined in `crates/turborepo-cli/src/cli/agent_guidance.rs`. Removing the managed block while updates are enabled means a later qualifying invocation will add it again. Set `"agentGuidance": false` in the root `turbo.json` or `turbo.jsonc` to opt out; this does not remove an existing block. Keep the block committed with your work to avoid an uncommitted change on the next agent invocation.
<!-- END:turborepo-agent-rules -->
