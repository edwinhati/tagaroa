# Tagaroa

The Tagaroa workspace: a door that signs staff in, a workspace shell that mounts
each working domain, a back office for identity and access, and the core service
behind all three. A Bun + Turborepo monorepo.

## Layout

| Workspace                                             | What it is                                                                                                                 | Local port               |
| ----------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| `servers/core`                                        | NestJS on Bun under `/api`: Better Auth, access control, directory, audit, HR sync, NetBird sync, notifications            | 8080                     |
| `apps/auth`                                           | The door: sign-in, second factor, temporary-password change, re-authentication. Accounts are issued, never registered      | 3001                     |
| `apps/workspace`                                      | The shell, and the microfrontends proxy's default application                                                              | 3000 (proxy), 3002 (app) |
| `apps/admin`                                          | The back office: people, identity safety, subsidiaries, business access, network access, the Frappe HR link, notifications | 3003                     |
| `domains/engineering`                                 | The engineering domain, mounted by the proxy at `/engineering`                                                             | 3010                     |
| `packages/contracts`                                  | `@repo/contracts`: the shapes that cross the core ↔ app boundary                                                           | —                        |
| `packages/shell`                                      | `@repo/shell`: admission, chrome, origins and the auth client every app shares                                             | —                        |
| `packages/ui`                                         | `@repo/ui`: the shared component library                                                                                   | —                        |
| `packages/email`                                      | `@repo/email`: the React Email shell notifications render in                                                               | —                        |
| `packages/test-support`, `packages/typescript-config` | Test helpers and `tsconfig` bases                                                                                          | —                        |

`CONTEXT-MAP.md` says what each workspace owns; `AGENTS.md` holds the working
rules (issues, changesets, CI, dependencies).

## Run it locally

Bun is pinned in `package.json` (`engines.bun`); Node 24.15 or later is also needed,
and so is [hk](https://hk.jdx.dev) 2.8.0 or later (`brew install hk`): `bun install`
runs `hk install`, and fails without it (`docs/agents/git-hooks.md`).

```sh
bun install
docker compose -f infra/docker/docker-compose.yml up -d postgres   # creates the tagaroa database
cp servers/core/.env.example servers/core/.env                     # then set BETTER_AUTH_SECRET
(cd servers/core && bun run db:migrate)
(cd servers/core && bun scripts/bootstrap-admin.ts you@example.com) # the first super-admin
bun dev
```

`infra/docker/init-database.sh` creates the `tagaroa` role and database only when
the Postgres volume is first initialised. If core or `bun run test:integration`
fails with `role "tagaroa" does not exist`, the volume is older than that script:
run it once with
`docker compose -f infra/docker/docker-compose.yml exec postgres bash /docker-entrypoint-initdb.d/init-database.sh`
(it is idempotent), or remove the volume to start afresh.

Each app has its own `.env.example`. `bun dev` runs every workspace through
Turborepo; `bun dev --filter=@apps/admin` runs one. The frontends attach
impeccable live when it is installed; `dev:plain` runs Vite without it.

## Checks

```sh
bun run lint && bun run format && bun run check-types
bun run boundaries && bun run knip
bun run test && bun run build
bun run check:changesets "$(git merge-base origin/main HEAD)"   # needs the change and its changeset committed
bun run check:infra        # when infra, scripts or workflows change; needs shellcheck and actionlint
bun run test:integration   # needs the local Postgres
bun run test:e2e -- --project=chromium   # the auth then admin browser suites
```

`test:e2e` runs `apps/auth`'s Playwright suite and then `apps/admin`'s, one
after the other because both change the same seeded operator. With no
`--project` it runs chromium, webkit and mobile-chromium; the pull request runs
those and firefox, one job per browser, and skips a suite the change cannot reach
(`scripts/ci/qa-scope.sh`).
`docs/agents/bun-playwright-testing.md` covers the browser setup.
The exploration suites are separate and never run in CI: `bun run test:exploration`
needs no model, `bun run explore` needs a local one (`docs/qa/exploration.md`).

Both suites start their own servers on fixed ports: core on 18080, the door on
13001, the workspace on 13002, admin on 13003 and engineering on 13010
(`packages/test-support/src/e2e-stack.ts`). They never reuse a server, so
another program on one of those ports, such as a container tool, can end the run
with `Timed out waiting 120000ms from config.webServer`: free that port and run it
again. The suites use the same database as
`test:integration`, and read the same `TEST_DATABASE_URL` and `POSTGRES_PORT`.
They leave accounts and subsidiaries behind. Admin pages that read whole lists slow
down as these pile up: with 7,000 accounts and 600 subsidiaries, three admin tests
timed out on every run. If tests start to time out, drop and recreate the test database.

`check:infra` only sees files git tracks: `git add` a new script or `*.test.sh` first,
or it is skipped without a word.

A pull request that adds a migration must also pass the migration gate
(`docs/ops/migrations.md`):
`bash scripts/ci/gates.sh migrations "$(git merge-base origin/main HEAD)" HEAD`. Both
compare from the merge base: against a newer `main`, what it added reads as removed here.

`format` only checks; `bun run format:fix` rewrites the files it flags.

Run `bun install` again after pulling a dependency bump: a stale `node_modules` fails
`check-types` and the tests against the old package rather than the pinned one.

`test:integration` starts the compose Postgres, connects as `postgres:postgres`
on 5432 and creates `tagaroa_test` owned by the `tagaroa` role (missing on an
old volume: see "Run it locally"). A Postgres installed on the machine and
already listening on 127.0.0.1:5432 answers instead of the compose one and fails
the same way, so stop it or use another database. To use another database,
set `TEST_DATABASE_URL`. The suite then migrates that database and
skips creating it, though it still runs `docker compose up` for the compose
Postgres first, and it skips `access-migrations` and `member-unique`, which
create databases of their own on 5432. Whatever server it names needs the roles
`postgres` (a superuser) and `tagaroa` with those names as passwords:
`database-timezone` signs in as both. The database must be UTF-8 (`create database … encoding
'UTF8' template template0`): on a server set up in the C locale it is not, and `last-super-admin`
fails with `requested character too large for encoding`. The compose container binds 127.0.0.1:5432 too, so to keep a
machine Postgres there, move it with `POSTGRES_PORT` and point the suite at
it:

```sh
cd servers/core
POSTGRES_PORT=55450 \
TEST_DATABASE_URL=postgresql://tagaroa:tagaroa@127.0.0.1:55450/tagaroa_test \
bun run test:integration
```

Run it from `servers/core`: the root script goes through Turborepo, which passes
`TEST_DATABASE_URL` on but drops `POSTGRES_PORT`. Create `tagaroa_test` (owned
by `tagaroa`) in that container once beforehand. Keep `POSTGRES_PORT` set on
every later `docker compose up` too, or compose recreates the container on 5432,
where it cannot start beside the machine's Postgres. The browser suites run
`docker compose up` as well, so set both variables for them too:

```sh
POSTGRES_PORT=55450 \
TEST_DATABASE_URL=postgresql://tagaroa:tagaroa@127.0.0.1:55450/tagaroa_test \
bun run test:e2e -- --project=chromium
```

Unlike `test:integration`, the root `test:e2e` passes both on.

To run one browser file, run the app's own suite and name it (add a `-g` with part of a
test's title for one test):
`cd apps/admin && bun run test:e2e --project=chromium unread`.

To run one file, give its path with a leading `./`:
`bun test ./test/integration/notification-admin.integration.ts` (with the same
two variables). The files are named `*.integration.ts`, not `*.test.ts`, so Bun
treats a bare name as a filter and finds nothing.

Core's tables store `timestamp` without a time zone, and core compares them
with its own UTC clock. A timestamp written with the database's `now()` is
therefore only right in a UTC session. Core's own connections
(`createDatabase` in `servers/core/src/platform/database/database.module.ts`)
ask for one when they connect, so the app works whatever time zone the server
is set to. Several integration files, `notification-queue` among them, open
their own connections and write with `now()` too. The compose Postgres runs in UTC, because the image
defaults to it. On a server in another time zone, run
`alter database <database> set timezone to 'UTC'` before the suite connects; it
applies to new sessions, and a role-level `timezone` setting or a client `PGTZ`
overrides it. Otherwise their timestamps are off by the offset, and on a server
ahead of UTC, such as Asia/Jakarta, `notification-queue`'s messages are not due
yet and it fails.

## More

- `docs/agents/`: architecture notes (API conventions, route authorization, administration, design system, workspace domains)
- `docs/adr/`: decisions
- `docs/security/`: access operations, the access-control rollout and the Frappe HR connection
- `docs/ops/` and `infra/deploy/README.md`: deploying dev and prod
- `infra/frappe/README.md`: the self-hosted Frappe HR that core's HR sync reads
- `.changeset/README.md`: versions and releases
