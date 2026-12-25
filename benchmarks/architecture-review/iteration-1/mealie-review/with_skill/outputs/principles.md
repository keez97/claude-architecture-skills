# Architecture principles: Mealie

Maintained by architecture-review. Edit freely; later reviews read this first.

## Context
Self-hosted recipe manager, meal planner and shopping list. FastAPI + SQLAlchemy backend,
Nuxt 4 SPA served by the backend from one container, SQLite or Postgres. Used by households.
Volunteer maintainers and many occasional contributors; about half of all commits are
dependency and translation bots.

## Drivers (most important first)
1. Occasional contributors can make a change correctly, and a few maintainers can review it
   cheaply. (assumed 2026-12-25; top hotspot files each had 11-14 authors in 12 months)
2. Self-hosters' data survives upgrades and backup/restore, on SQLite and Postgres.
   (assumed 2026-12-25; restore tests replay real backups on both engines)
3. Group and household isolation holds. (assumed 2026-12-25; stated in CLAUDE.md as
   "all data scoped to groups and households")
4. One container, no external broker or worker. (inferred: in-process scheduler and event bus)
5. Household scale; no growth driver. (assumed 2026-12-25)

## Principles
- Controllers handle HTTP; plain CRUD may go controller -> repository through `HttpRepo`;
  anything with logic or side effects goes through a service.
  Source: CLAUDE.md states controller -> service -> repo; the code follows the looser rule
  (21 of 50 controller files import no service). Inferred, not confirmed.
- Repositories come from `AllRepositories` with an explicit group/household scope; an
  unscoped repository is a deliberate, visible choice. Source: CLAUDE.md; `NOT_SET` sentinel
  in `mealie/repos/repository_generic.py`.
- Pydantic schemas are named by stage suffix (Create/Update/Save/Out/Summary/Draft).
  Source: CLAUDE.md; applied in commit 1f18a45e.
- TypeScript API types and schema `__init__` exports are generated, never hand-edited.
  Source: CLAUDE.md.
- Rules that matter are enforced by a test or lint rule, not by review alone.
  Source: inferred from `.semgrep/authz.yml`, `test_route_permissions.py`, and the
  datetime-column backup guard test.
- Frontend shared state lives in composables, not a store library. Source: CLAUDE.md.

## Accepted trade-offs
- Scheduler and event bus run in-process; notifications and webhooks are fire-and-forget.
  Fits driver 4 at household scale. Source: architecture review 2026-12-25, not yet
  confirmed by a maintainer.
- Storage columns and API fields share names; a new field touches model, migration, schema
  and generated types. Source: architecture review 2026-12-25, not yet confirmed.

## Not worth reviewing
- Nothing recorded.

## Open questions
- Is `UVICORN_WORKERS` > 1 a supported configuration? (assumed no)
- Are third-party API consumers a driver, given the stated semver policy? (assumed minor)
- Should bulk recipe actions and imports emit the same events as single-recipe routes?
  (assumed undecided)
- Is the stricter CLAUDE.md layering rule the target, or the looser one the code follows?
  (assumed the looser one)
