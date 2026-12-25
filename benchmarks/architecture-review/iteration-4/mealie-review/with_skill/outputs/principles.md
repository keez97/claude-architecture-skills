# Architecture principles: Mealie

Maintained by architecture-review. Edit freely; later reviews read this first.

Status: first draft, 2026-12-25. Nobody was available to confirm anything, so
every entry is either stated in the repo or inferred from code and history.

## Context
Self-hosted recipe manager, meal planner and shopping list. FastAPI +
SQLAlchemy backend (SQLite by default, Postgres supported), Nuxt 4 frontend
generated statically and served by the backend from one container. Typically
one instance per household. Volunteer-maintained: in the last 12 months two
people made about two thirds of the human commits (410 and 178 of 880), and
the rest came from a long tail of contributors with 23 commits or fewer each.

## Drivers (most important first)
1. An occasional contributor can make a change correctly, and two maintainers
   can review it without knowing unwritten rules. (assumed; inferred from the
   contributor distribution and from the semgrep/permission-snapshot checks)
2. Self-hosters do not lose data on upgrade, backup or restore. (assumed;
   inferred from the versioned restore fixtures in `tests/data/backups/` and
   the SQLite + Postgres CI matrix)
3. Operations stay simple: one container, one process, no extra
   infrastructure. (assumed; inferred from `docker/` and the in-process
   scheduler and event bus)
4. Groups and households cannot read or write each other's data. (stated in
   `CLAUDE.md`; six scoping fixes in the last 12 months)

## Principles
- Controllers in `mealie/routes` handle HTTP and delegate business logic to
  services; services use repositories from `AllRepositories`; repositories
  are scoped to group/household when constructed. Source: `CLAUDE.md`.
  Thin CRUD controllers may use repositories directly through the `HttpRepo`
  mixin (seen in 20 route files).
- Nothing below `mealie/routes` imports from it. Source: inferred; true for
  `core`, `db`, `repos`, `schema`, with a small number of exceptions in
  `services` (see review of 2026-12-25).
- Pydantic schemas are the source of truth for the API; TypeScript types,
  schema exports and test route helpers are generated and never hand-edited.
  Source: `CLAUDE.md`.
- Schema classes are named by stage: `Create`, `Update`, `Save`, `Out`,
  `Summary`, `Draft`. Source: `CLAUDE.md`; convention dates from 2026-11.
- Server-initiated HTTP goes through `mealie/pkgs/safehttp`. Source:
  inferred; it owns timeouts and the SSRF rules.
- Rules that reviewers would otherwise have to remember are enforced by a
  test or a lint rule. Source: inferred from `.semgrep/authz.yml`,
  `tests/integration_tests/test_route_permissions.py` and
  `test_every_datetime_column_survives_a_backup`.
- Frontend: `<script setup lang="ts">` everywhere; typed API clients in
  `frontend/app/lib/api`; composables rather than global stores. Source:
  `CLAUDE.md`; 243 of 244 components.

## Accepted trade-offs
- In-process scheduler and event bus, with no durable queue. Lost
  notifications are acceptable for a household app. (inferred)
- Generated files are committed, so frontend-only contributors do not need
  the Python toolchain. (inferred)
- Migration downgrades are not maintained; the way back is a backup. (inferred
  from 7 of 67 empty `downgrade()` bodies)

## Not worth reviewing
- None recorded.

## Open questions
- Is restoring a backup the supported way back after a bad upgrade?
  (assumed yes)
- Is more than one uvicorn worker a supported configuration? (assumed no:
  one process is the supported shape)
- Should importers and bulk operations emit the same events as single-recipe
  edits? (assumed yes, possibly as one bulk event)
- Is thin CRUD straight from controller to repository an accepted exception
  to the service layer? (assumed yes)
