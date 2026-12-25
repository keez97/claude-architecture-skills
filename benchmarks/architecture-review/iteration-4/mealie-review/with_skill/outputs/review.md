# Architecture review: Mealie (whole repo)

## Verdict

The structure is sound and unusually well defended for a volunteer project: dependencies point downward, reads are tenant-scoped by construction, and the frontend is uniform. Where it works against maintainers is that several rules which must hold on every PR live only in reviewers' heads: "types match the API", "every write path publishes its event", "every new table is added to the restore list". The first thing I would change is to put a frontend type-check and a generated-file drift check into CI. The first data-safety fix is to make restore validate before it drops the database.

## Basis

- **Depth:** about 96k source lines, so four parallel reviewers (boundaries, data, failure/operations, fit) and two independent verifiers who tried to refute each candidate. Nothing was rejected outright; most claims were narrowed.
- **Nothing was executed.** No tests, generators or restores were run, so every finding is from static reading and git history.
- **Git evidence:** 12 months, 880 human commits, from a shallow clone, so older history may be cut off.
- **Framework behaviour** (alembic, uvicorn, Nuxt build) rests on recall; no installed packages were available to check.

Assumptions, since nobody could confirm them:

1. **Top driver is contributor and reviewer ease.** Two people made 588 of the 880 human commits; the rest is a long tail of 23 or fewer each.
2. **Self-hosters must not lose data** on upgrade, backup or restore, and restoring a backup is the supported way back.
3. **One container and one process** is the supported shape.
4. **Group/household isolation matters** even though most installs have one household.
5. **Thin CRUD from controller straight to repository** is an accepted exception to the service layer.

I wrote these to `docs/architecture/principles.md` (uncommitted). Correct that file and the rankings below may change.

## Findings

### F1 · A schema change can break the frontend and still pass CI — confidence: high

**Evidence**
- `frontend/package.json` has no typecheck script and `vue-tsc` is not a dependency.
- `.github/workflows/test-frontend.yml` runs lint and vitest only; `mise.toml` defines `ui:check` as lint plus test.
- No workflow runs the schema, type or route generators. The only codegen in CI is locales, in `.github/workflows/locale-sync.yml`.
- `CLAUDE.md` says all code must pass type checking and asks reviewers to confirm by eye that generated files were regenerated and not hand-edited.
- 29 of 31 human commits touching `frontend/app/lib/api/types` also touched backend code. Commit 1f18a45e renamed response types across 385 files with no type gate.

**Why it matters**
Driver 1. Generated types exist to carry backend changes to the frontend, but nothing fails when a renamed field is missed in one of 243 components. Two reviewers catch it by reading, or users catch it at runtime; end-to-end coverage is three Playwright specs.

**Recommendation**
- First step: add `vue-tsc` and a `nuxt typecheck` step to `test-frontend.yml` as non-blocking, to learn the current error count.
- Add a drift job that runs `dev/code-generation/main.py schema types data-paths routes`, formats, then `git diff --exit-code`.
- Fix or baseline the errors, then make both required and add the type-check to `ui:check`.

**Cost / risk**
- One dev dependency and two CI steps.
- The drift job needs Python and Node together, and must exclude the `locales` generator, which calls Crowdin.
- The first type-check run may surface a backlog.

**Not verified**
- Whether the tree type-checks or is in sync today.
- Whether `nuxt generate` fails on type errors in the pinned version (recall says no).

### F2 · A failed restore leaves an emptied database, and a successful one on Postgres leaves three tables broken — confidence: high

**Evidence**
- `mealie/services/backups_v2/backup_v2.py:95-133` checks only that the zip has a data directory and `database.json`, then drops all tables. The alembic upgrade and the inserts run afterwards in separate transactions (`mealie/services/backups_v2/alchemy_exporter.py:204-267`).
- The safety copy is SQLite-only and named by date (`backup_v2.py:34-42`), so a same-day retry overwrites it with the wiped database. The Postgres branch is `pass`.
- `BackupSchemaMismatch` is caught in `mealie/routes/admin/admin_backups.py:115` but never raised, and `schema_version()` has no callers. The docs promise that a mismatched restore "will throw an error and alert the user".
- `alchemy_exporter.py:232-248` hard-codes 15 Postgres sequences to reset. 18 tables have integer ids; `ai_provider_headers`, `ai_provider_params` and `recipe_note_ref_link` are missing, all added in 2026.
- The sibling hand-kept list for datetime columns has a guard test (`tests/unit_tests/services_tests/backup_v2_tests/test_alchemy_exporter.py:21`); the sequence list has none.

**Why it matters**
Driver 2. Restoring a backup from a newer version, or one with a bad row, returns a 500 and leaves empty tables; on Postgres nothing is kept. After a successful Postgres restore, the next insert into those three tables should hit a duplicate key. A contributor adding a table has nothing pointing them at the list.

**Recommendation**
- First step: before `drop_all()`, read `schema_version()` and raise `BackupSchemaMismatch` when the revision is unknown to this build. The route already maps it to an error.
- Put a time in the SQLite copy name, and call the existing `backup()` before the drop on Postgres.
- Add a test asserting every integer-id table is covered (it fails today for three), then derive the list with `pg_get_serial_sequence`.

**Cost / risk**
- Confined to two files plus tests.
- A pre-restore backup uses disk and slows restore.
- The sequence code runs only on the Postgres CI leg.

**Not verified**
- No restore was run; the duplicate-key symptom is inferred.
- Whether alembic raises on an unknown revision.

### F3 · Notifications fire only when a change comes through the right HTTP handler — confidence: high

**Evidence**
- `publish_event` lives on the base controller (`mealie/routes/_base/base_controllers.py:189-204`). No service publishes anything; `mealie/services/recipe/recipe_service.py` has no dispatch.
- Silent write paths: bulk delete (`mealie/routes/recipe/bulk_actions.py:70-77`), importers (`mealie/services/migrations/_migration_base.py:229`), per-recipe bulk scraping, and the image and asset endpoints.
- `EventTypes.data_migrations`, `data_import` and `data_export` exist with notifier subscription flags but are never dispatched, so users can subscribe to events that never fire.
- A scheduler task imports its publisher from a route module (`mealie/services/scheduler/tasks/delete_old_checked_shopping_list_items.py:7`) and re-implements `publish_event`.
- Commit e52a887e ("publish all mealplan create, update, and delete events") fixed a bug of this class.
- The same inversion shows in errors: 24 sites below the route layer raise HTTP errors (16 in services, 8 in repositories), and `mealie/routes/recipe/recipe_crud_routes.py:269-305` unpacks `HTTPException.detail` to recover the scraper's error.

**Why it matters**
Driver 1. Anyone adding an endpoint, importer or scheduled task must know to hand-copy a publish block, and reviewers must notice when it is missing. The failure is silent.

**Recommendation**
Publish from the service that performs the write, and raise domain exceptions below the routes.
- First step: move `publish_list_item_events` into `mealie/services/household_services/` and import it from both callers. This removes one of the only two service-to-route imports with no behaviour change.
- Then give `RecipeService` an optional event bus and move the controller copies over one endpoint at a time.
- For errors, start with the query-filter 400: one typed exception plus one handler in `mealie/app.py`, keeping the response body identical.

**Cost / risk**
- `integration_id` comes from the request and must be passed into the service.
- Imports and bulk deletes would start emitting events; send one bulk event per import rather than one per recipe.
- Double-publishing is possible mid-migration.
- The frontend reads `detail.message`, so response bodies must not change.

**Not verified**
- Whether the silent paths are intentional. Nothing written says so, and `bulk_actions.py:72` carries a TODO acknowledging the debt.

### F4 · Tenant scoping protects reads by construction but writes only where someone remembered — confidence: medium

**Evidence**
- Six scoping fixes landed between July and November 2026: 622abec4, cf0c0f4f, b525154f, 3be8f3d8, f2873227, ab0c8d60.
- Central guards now exist: `_keep_scope` on update (`mealie/repos/repository_generic.py:98-108`) and scoped nested lookups in `mealie/db/models/_model_utils/auto_init.py:82-137`.
- Remaining gap: `create()` and `create_many()` do not stamp the repository's scope (`repository_generic.py:186-217`).
- Plain foreign-key columns from the payload are set with no ownership check (`auto_init.py:194-196`), for example `food_id`, `unit_id` and `label_id` on shopping-list items.

**Why it matters**
Driver 4, then driver 1. A volunteer adding a relationship gets id-based linking for free and must know to defend against it. The fix history shows this being found one case at a time.

**Recommendation**
- First step: make scoped repositories overwrite `group_id` and `household_id` on create when a scope is set and the column is real.
- Add a test that walks every relationship to a group-owned model and asserts a foreign group's id is not linked.
- Do not make `auto_init` refuse unscoped lookups yet. That breaks the 26 legitimately unscoped callers and every parent model without a group column.

**Cost / risk**
- `AIProvider.group_id` is an association proxy and needs skipping.
- The walking test will probably find cases to fix.

**Not verified**
- No live cross-group write was found or exercised.
- This is irrelevant on single-group installs.

### F5 · Most recipe-area PRs land in one 1,025-line controller with three reasons to change — confidence: medium

**Evidence**
- `mealie/routes/recipe/recipe_crud_routes.py` has 26 endpoints; the next largest route file is 497 lines.
- Its 23 commits in 12 months, from 10 authors, split by subject into 10 import/scrape/AI, 8 or 9 image/asset, 2 CRUD and 3 cross-cutting.
- Non-HTTP logic sits in the controller: SSE import orchestration (lines 269-355) and asset naming, path validation and disk write (lines 89-119 and 926-977).

**Why it matters**
Driver 1. An asset security fix and an import feature are reviewed in the same diff context. The asset rules are reachable only through HTTP, so importers cannot reuse them or unit-test them.

**Recommendation**
- First step: move `_save_recipe_asset` and its allow-list into `mealie/services/recipe/recipe_data_service.py`, leaving the endpoints calling it.
- Then move the import routes (lines 188-586) into a sibling controller, with shared helpers hoisted to `mealie/routes/recipe/_base.py`.
- Move image and asset routes in a later PR.

**Cost / risk**
- URLs do not change.
- Route order constrains the split: `/create/image` must register before `/{slug}/image`, and `/suggestions` before `/{slug}`.
- Open PRs against the file will conflict once.

**Not verified**
- Commits were classified by subject, not by hunk.

### F6 · Multi-step writes can stop halfway because every repository call commits on its own — confidence: high on mechanism, low on impact

**Evidence**
- 21 `.commit()` calls in `mealie/repos`, seven of them inside the generic create, update and delete methods. There is no transaction helper.
- The shopping-list merge commits the summed quantity, then separately deletes the merged-away items (`mealie/services/household_services/shopping_lists.py:430-444`).
- Group creation is four separate commits (`mealie/services/group_services/group_service.py:30-48`).

**Why it matters**
Driver 2, weakly. A failure between the two commits leaves a double-counted list item or a group with no household. It needs a crash or database error in a narrow window, and the result is recoverable.

**Recommendation**
Do not start here. When the shopping-list service is next reworked, add a session-level "defer commit" flag and wrap that one merge. The flag must live on the session, because services rebuild repositories from it in about 20 places.

**Cost / risk**
- Repository error handlers call `session.rollback()`, which would abort an outer transaction, so they need savepoints.
- About 19 commits outside the repositories bypass any such flag.

**Not verified**
- How often partial states occur in practice.

## Suggested order

1. **F1, the CI gates.** Cheapest, touches no application code, and makes every later refactor safer to review.
2. **F2, the restore guard and sequence test.** Small and self-contained, and the only finding where a user loses data today.
3. **F3's first step, then F5's first step.** Both are pure moves, and F5 gets easier once event publishing has left the controller.
4. **F4's create-stamping and walking test.**
5. **F6 only opportunistically.**

## Deliberately not recommending

- **Forcing every controller through a service.** 23 of 59 endpoint modules are thin CRUD through the `HttpRepo` mixin; pass-through services would add files and remove no cost.
- **Replacing the vendored class-based controller.** It is one stable 209-line file under 55 controllers.
- **A job queue, durable event bus or external scheduler.** The in-process loop survives a raising task, and lost notifications are acceptable here.
- **Splitting `settings.py`.** Its churn is one field per feature; sub-modules already exist.
- **Filling in the empty `downgrade()` bodies.** Backups are the way back, which is why F2 ranks high.
- **Automatic scheduled backups.** They were removed on purpose, per `features.md:298`.
- **Generating the frontend API clients.** 47 hand-written files is real boilerplate, but history shows no route-mismatch bugs, and F1 covers the type half.
- **Supporting multiple uvicorn workers.** It is non-default and documented with a caution. Startup migration and webhooks would run once per worker; say so in the docs rather than add locking.
- **Banning direct API calls in pages.** 75 of 239 `.vue` files call the API directly, all through the typed clients.
- **Enabling SQLite foreign keys.** It would break deletes on existing databases that already hold dangling rows.

## Worth preserving

- **Downward-only imports.** Nothing in `core`, `db`, `repos` or `schema` imports from `mealie/routes`; `services` has exactly two such imports (see F3).
- **Mechanical authorization checks.** `.semgrep/authz.yml` and `tests/integration_tests/test_route_permissions.py` both run in CI. This is the model for F1 and F2.
- **Scope as a required argument.** Forgetting to pass a group raises instead of returning everything (`mealie/repos/repository_generic.py:551-577`).
- **Restore fixtures from real installs.** `tests/data/backups/` holds nine backups at six revisions, replayed in tests, and backup dumps tables by reflection so new columns need no backup code.
- **Both databases in CI.** Tests run against SQLite and Postgres on alembic-migrated schemas.
- **`mealie/pkgs/safehttp`.** One wrapper owns timeouts and SSRF rules for outbound calls.
- **`mise.toml` as the single task source**, shared by CI, the devcontainer and the docs.
- **Frontend uniformity.** 243 of 244 components use `<script setup lang="ts">`, with one store factory behind all nine stores.

## Noticed in passing

- **Scheduled webhooks skip groups.** `mealie/services/scheduler/tasks/post_webhooks.py:71` rebinds the `household_id` parameter inside the loop, so from the second group on, the previous group's household id is reused. I read the code and it does this; I did not run it.
- **One bad webhook URL cancels the rest.** In the same path nothing catches a failed post, so one unreachable URL aborts that tick's remaining webhooks, and the window is never retried.
- **A secret is logged at boot.** `REVERSE_PROXY_AUTH_SECRET` (`mealie/core/settings/settings.py:504`) is a plain string and is not in the exclude list at `mealie/app.py:75-85`. `SCRAPER_PROXY_URL` can carry credentials the same way.
- **A latent migration break.** Migration `04ac51cbe9a4` queries the live `Group` model, so it will fail on fresh installs and restores the day `groups` gains a column. Two other migrations call live helpers, guarded by `try`.
- **The docs contradict each other on backups.** `faq.md:303` promises automatic daily backups; `features.md:298` says they were removed. `updating.md` has no guidance on going back a version.
- **Stale build instructions.** `docs/docs/contributors/developers-guide/building-packages.md:10-11` still says `yarnpkg`; the repo uses pnpm. The non-devcontainer setup lists no OS packages, though CI installs LDAP headers for `python-ldap`.
- **A no-op method.** `delete_all` in `repository_generic.py:302-304` builds a delete statement and never executes it; it has no callers.

## Not covered

- The running system: no tests, generators, restores or migrations were executed.
- Open PRs and issues, so I cannot say which of these are already in progress upstream.
- History older than the shallow clone.