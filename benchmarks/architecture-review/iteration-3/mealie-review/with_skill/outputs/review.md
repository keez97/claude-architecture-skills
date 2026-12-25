# Architecture review: Mealie (whole repo)

## Verdict

The structure is sound for a single-container, self-hosted app, and the layering mostly holds. What works against maintainers is that the rules every write must obey have no single home, and that several documented contributor steps are unchecked in CI. Tenant scope, permission checks, error mapping and event publishing are each re-applied by hand per route or repo method, and the history shows the fixes landing one bug at a time. I would first add a cross-tenant test that every repository is automatically enrolled in (finding 1).

## Basis

Nobody was available to confirm, so these are assumptions:

- **D1 – ease of change for a tiny core team.** Two people make most human commits; hotspot files see 11–14 authors a year; Renovate adds 775 commits a year.
- **D2 – user data survives upgrades.** Self-hosted, SQLite by default with PostgreSQL supported, migrations run at startup, and backup/restore is the documented recovery path.
- **D3 – tenant isolation by group and household.**
- **D4 – runs unattended on home hardware in one process.**
- **Stated principles** (`AGENTS.md`): repository-service-controller layering, Pydantic schemas as source of truth with generated TypeScript types, repositories "automatically" tenant-scoped, and "all code must pass type checking".

How the review was done:

- Four reviewers each took one lens, and a separate checker tried to refute every finding. None was rejected; most were narrowed, and the narrowed versions are what appear below.
- Everything comes from reading code and git history. Nothing was executed, because the filesystem is read-only and dependencies are not installed.
- Git evidence covers 12 months (880 human commits). The clone is shallow, so nothing before June 2025 is visible.
- I could not write the usual `docs/architecture/principles.md` or read saved memory, for the same read-only reason.

## Findings

### F1 · Tenant isolation depends on each author remembering it, and the misses are found one bug at a time — confidence: high (structure), medium (counts)

**Evidence**
- Scoping is applied per method through `_filter_builder` (`mealie/repos/repository_generic.py:88-96`). Roughly two dozen repo methods build statements with no scope and rely on their callers, for example `mealie/repos/repository_users.py:112-131` and the merge in `mealie/repos/repository_factory.py:108-131`.
- Nested writes rely on `mealie/db/models/_model_utils/auto_init.py:83-102`.
- Group-wide access is built inline as `get_repositories(..., household_id=None)` at 12 sites in 9 route files and 7 sites in 5 service files.
- Seven cross-tenant fixes landed between July and November 2026, in four different layers: `f2873227`, `cf0c0f4f` (repo), `ab0c8d60`, `3be8f3d8`, `c8e1f89a` (services), `b525154f` (controller), `622abec4` (`auto_init`).
- The generic harness `tests/multitenant_tests/test_multitenant_cases.py:13-19` enrols 5 of about 37 repositories and tests list endpoints only. No two-tenant test was found for webhooks, notifiers, meal-plan rules, invite tokens, reports or exports.

**Why it matters:** D3 and D1. The `AGENTS.md` claim that repos are scoped automatically is true only for generic CRUD. A contributor who adds a repo method or a nested relation gets no failure when they forget scope. No live leak was found; this is fragility.

**Recommendation**
1. Add one test that enumerates the `AllRepositories` properties and fails unless each has a cross-tenant case (get, update, delete, not just list) or an entry in a commented exemption list. This follows the existing `tests/integration_tests/test_route_permissions.py` pattern and changes no production code.
2. Work the exemption list down, starting with the resources from the fix commits.
3. Later, add a `_scoped_select()` helper in `RepositoryGeneric` and a `group_repos` accessor on `BaseUserController`, replacing the copies already in five controllers.

**Cost / risk:** test-only at first. The exemption list starts long, and some repositories need non-trivial seed data.

**Not verified:** the callers of every unscoped method; five families were checked and all are guarded today.

### F2 · A schema change can merge with stale generated types or type-broken frontend code — confidence: high (absence of checks), unknown (current drift)

**Evidence**
- No workflow runs `mise run dev:generate` and diffs the result. `.github/workflows/test-backend.yml` runs pre-commit, mypy, semgrep and pytest.
- `.github/workflows/test-frontend.yml:30-40` runs only lint and vitest. `vue-tsc` is not a dependency, and `frontend/nuxt.config.ts` has no `typescript` key.
- 29 of 59 commits touching `mealie/schema` also touch `frontend/app/lib/api/types`.
- The generator step is documented only in `AGENTS.md`, not in `CONTRIBUTING.md` or the developer guide.
- `24829f62` repaired type mismatches after the fact. `da1cf9dc` made generation deterministic, so a diff check is now feasible.

**Why it matters:** D1. Two rules in `AGENTS.md` are enforced only by reviewers' eyes. A first-time contributor who renames a field gets a green PR.

**Recommendation**
1. Add a step to the SQLite leg of `test-backend.yml` that runs the generators (excluding `locales`, which calls Crowdin) and then `git diff --exit-code`. Run it non-blocking for one cycle, then make it required.
2. Add `vue-tsc` with a `typecheck` script, run it non-blocking to measure the backlog, and make it required once the backlog is zero.
3. Add a paragraph to `docs/docs/contributors/developers-guide/code-contributions.md`.

**Cost / risk:** the backend job needs Node. Existing drift or a large type-error backlog will surface.

**Not verified:** whether the tree is in sync today, and which checks branch protection requires.

### F3 · The only recovery path can destroy the data it is meant to recover — confidence: high (code trace, not run)

**Evidence**
- `mealie/services/backups_v2/backup_v2.py:95-133` drops all tables in a committed transaction, and only then migrates to the backup's revision and inserts (`mealie/services/backups_v2/alchemy_exporter.py:202-260`).
- `BackupSchemaMismatch` is caught at `mealie/routes/admin/admin_backups.py:115` but never raised anywhere, although `docs/docs/documentation/getting-started/usage/backups-and-restoring.md:36` promises that error.
- The SQLite safety copy is named by date only and is overwritten on a same-day retry. For Postgres it is `pass` (`backup_v2.py:38-42`).
- The Postgres sequence reset is a hand-written list of 15 tables, while the models define 18. Missing: `ai_provider_headers`, `ai_provider_params`, `recipe_note_ref_link`.
- Startup migrations (`mealie/db/init_db.py:115-120`) take no snapshot, and automatic backups were removed (`docs/docs/documentation/getting-started/features.md:298`). There were 24 migrations in 2026.
- Post-migration data fixes run once and their failures are swallowed (`init_db.py:73-77`, `113-131`).

**Why it matters:** D2. Restoring a backup from a newer version, or any restore whose insert fails, leaves no tables. A second attempt the same day then overwrites the safety copy with the empty database. Every migrating release is a one-way door whose only exit is this restore.

**Recommendation**
1. In `BackupV2.restore`, resolve the backup's revision against Alembic's script directory before `drop_all`, and raise `BackupSchemaMismatch`; the route already maps it.
2. Timestamp the safety copy and never overwrite it.
3. Derive the sequence list from metadata, with a test.
4. Take a pre-migration SQLite snapshot in `init_db.main()`, keeping the last two.

**Cost / risk:** the first three steps touch two files. The snapshot costs disk on small hosts.

**Not verified:** Alembic's runtime behaviour on an unknown revision, and whether inserts actually collide on Postgres after a restore.

### F4 · A missed try/except turns a permission or not-found error into a 500 — confidence: high

**Evidence**
- There is no app-level handler for domain exceptions. The only one is the dev-only 422 handler at `mealie/routes/handlers.py:24`.
- `PermissionDenied` and `NoEntryFound` are plain `Exception` subclasses (`mealie/core/exceptions.py:18,52`).
- Mapping is per call site. `handle_exceptions` (`mealie/routes/recipe/recipe_crud_routes.py:144-183`) is invoked nine times; `mealie/routes/_base/mixins.py:72` and a few ad-hoc context managers cover other routes.
- Four recipe routes are unmapped today: bulk PUT and PATCH (`recipe_crud_routes.py:742-765`, `790-813`) and the two asset uploads (`:948`, `:993`).
- `HTTPException` is raised 14 times in `mealie/services` and 8 times in `mealie/repos`.
- Error details come in four shapes, and the frontend toast reads only `detail.message` (`frontend/app/plugins/axios.ts:41-43`).
- Earlier fixes of this class: `b377b394`, `41d9334e`.

**Why it matters:** D1. A new endpoint author must know which of three helpers to wrap with, and nothing fails if they don't.

**Recommendation**
1. Register FastAPI handlers for the `mealie/core/exceptions.py` types next to `register_debug_handler`, all emitting `ErrorResponse`. Existing per-handler try/except still wins, so behaviour changes only where nothing was caught.
2. Delete `handle_exceptions` call sites one controller at a time.
3. Extend `.semgrep/authz.yml` to forbid `HTTPException` below the route layer.

**Cost / risk:** some endpoints change from 500 to 403 or 404. The recipe-specific `IntegrityError` message must stay local.

**Not verified:** the 500s were read from code, not reproduced.

### F5 · Recipe write rules and notifications live in one 1,025-line controller, so each new route re-implements them — confidence: high

**Evidence**
- `mealie/routes/recipe/recipe_crud_routes.py` is one class with 37 methods. It had 23 human commits in 12 months: 10 import/scrape/AI, 9 images/assets, 2 CRUD, 2 cross-cutting.
- Asset upload does its validation and disk write in the controller (`:926-977`), before the service's permission check runs. `14cfa574` had to add hand-placed pre-checks to three routes.
- Event publishing exists only on controllers (`mealie/routes/_base/base_controllers.py:189-204`). There are 11 `publish_event(` calls in this file and none in `mealie/routes/recipe/bulk_actions.py`, so bulk delete, tag and categorize notify nobody.
- A scheduler task imports a controller module to publish (`mealie/services/scheduler/tasks/delete_old_checked_shopping_list_items.py:7`).

**Why it matters:** D1 and the stated "controllers delegate business logic". Whether a household's webhook hears about a deletion depends on which route the UI used. The file with the most authors is where three unrelated concerns meet.

**Recommendation**
1. Move `publish_list_item_events` out of `mealie/routes/households/controller_shopping_lists.py` into `mealie/services/event_bus_service/`. This removes the services-to-routes import with no behaviour change.
2. Add `RecipeService.add_asset` with the permission check inside, mirroring the existing `update_recipe_image` (`mealie/services/recipe/recipe_service.py:789-808`).
3. Split the import and asset routes into sibling modules, as `bulk_actions.py` and `exports.py` already are.
4. Move recipe event publishing into the service last.

**Cost / risk:** route ordering when splitting (`/create/...` must match before `/{slug}`). Bulk operations would start emitting events, so pick per-recipe or one bulk event before enabling that.

**Not verified:** whether silent bulk operations are intended; no comment or history says so.

### F6 · A recipe's, shopping list's or meal plan's household is whatever its creator's household is right now — confidence: high (mechanism), unknown (intent)

**Evidence**
- `household_id` is an association proxy through the owning user, not a column: `mealie/db/models/recipe/recipe.py:57`, `mealie/db/models/household/shopping_list.py:154`, `mealie/db/models/household/mealplan.py:67`.
- Deleting a user cascade-deletes their shopping lists and meal plans (`mealie/db/models/users/users.py:90-106`). Recipes are reassigned by hand (`mealie/repos/repository_users.py:57-95`, `9e5af2b7`).
- An admin moving a user re-resolves household by name (`users.py:183-201`).
- Compensating code already exists: `mealie/db/fixes/fix_migration_data.py:19-70` and the ownerless-recipe filter at `mealie/repos/repository_recipes.py:392`.

**Why it matters:** D2 and D3. Removing the member who created the shared weekly list deletes it for everyone. Moving a user to another household takes everything they created with them.

**Recommendation**
1. Add a nullable `household_id` column to the three tables, backfilled from the user and set on create, while still reading through the proxy.
2. Switch reads to the column table by table, shopping lists first.
3. Reassign lists and plans on user delete instead of cascading.

**Cost / risk:** this is the most expensive change here. It needs a migration on the three busiest tables for both databases and a decision for rows with no user. I would do it after F1 and F3, which make it safer.

**Not verified:** whether "my data follows me" is intended; the commit that introduced households predates the visible history.

### F7 · Client caches are reset on logout from two hand-kept lists, and one cache is already missing — confidence: high (mechanism), medium (impact)

**Evidence**
- Logout calls `clearAllStores` (`frontend/app/composables/store/index.ts:23-33`, nine resets) and `clearComposableCaches` (`frontend/app/composables/use-clear-composable-caches.ts:8-15`, six resets), then navigates without a reload (`frontend/app/composables/use-auth-backend.ts:157-186`).
- `resetMealplanRuleStore` (`frontend/app/composables/use-mealplan-rules.ts:59`) is called only from its test. That cache was added in `d5ccb6d4`, after the list was created by a cross-user leak fix (`3ddb47ac`).
- Seven stores share one module-level array between their logged-in and public variants, with separate "initialized" flags (for example `frontend/app/composables/store/use-food-store.ts:6-10`).

**Why it matters:** D3 on a shared household device. After an explicit non-OIDC logout, the next user's meal-plan dialog filters by the previous household's rules until a reload. The same bug class was fixed once and recurred.

**Recommendation**
1. Add `resetMealplanRuleStore()` to `clearComposableCaches()`; that one line fixes the live miss.
2. Add a `registerSessionReset(fn)` helper so that declaring a cache registers its reset, move the 15 existing resets onto it, and give the public store variants their own ref.

**Cost / risk:** frontend only, about 15 files changed mechanically.

**Not verified:** not reproduced in a browser.

## Suggested order

1. **F1 step 1 and F2 step 1.** Both are test or CI only, change no behaviour, and protect every later change, including the others on this list. Both are good first contributions.
2. **F3 step 1** (validate before dropping) and **F7 step 1** (the one-line reset). Each is small and closes a live gap.
3. **F4** handler registration, then **F5**. F4 removes the try/except boilerplate that makes the recipe controller hard to split.
4. **F6** last. It needs the tenant test from F1 and a trustworthy restore from F3 underneath it.

## Deliberately not recommending

- **A service for every controller.** About 150 plain-CRUD handlers go through the `HttpRepo` mixin, which is cheaper and consistent. Change the `AGENTS.md` sentence to "CRUD through the mixin, rules in a service" instead.
- **A unit of work across repositories.** Repos commit per call (21 sites), so multi-step operations are several transactions. This is real, but on one process the failures are rare and shopping-list references partly self-heal. Revisit if half-applied lists show up in bug reports.
- **Splitting `mealie/core/settings/settings.py`.** It is a hotspot because each feature adds an environment variable; the edits are additive and low-conflict.
- **Replacing `auto_init` or separating ORM field names from API names.** It is what makes adding a field a one-line change; F1 guards the dangerous part.
- **A job queue, persistent scheduler, structured logging or metrics.** None is proportionate for one container.
- **Pinia, feature folders, or a generated API client in the frontend.** Dependency direction is clean and the hand-written client is small.
- **Runtime downgrade support.** An old image on a new schema fails closed; fixing restore (F3) is the better investment.

## Worth preserving

- **The scope sentinel** (`mealie/repos/_utils.py`, `repository_generic.py:545-577`): building a group repository without stating scope raises, so every unscoped use is a visible decision.
- **Permissions as a reviewed table**: `require(Perm.X)` in `mealie/routes/_base/permissions.py`, the route snapshot test, and semgrep rules in CI. This is the model for F1 and F4.
- **`mealie/pkgs/safehttp`**: forced timeouts, body caps and SSRF checks for every outbound request, in one place.
- **Dialect-neutral backups** with nine historical fixtures restored in tests, and CI on both SQLite and Postgres.
- **Eager loading declared beside each schema** (`loader_options()`), which keeps list reads at a fixed query count.
- **`mise.toml`** as the single toolchain source for local, devcontainer and CI.

## Noticed in passing

- **Scheduled webhooks, multi-group instances** (`mealie/services/scheduler/tasks/post_webhooks.py:63-71`): the inner loop rebinds the `household_id` parameter, so after the first group every later group is queried with a stale household id and matches nothing. I confirmed this by reading; it was not run.
- **Scheduled webhooks, failure isolation**: nothing in the chain catches per household, so one blocked URL ends the run for everyone after it. LAN addresses are blocked by default, and the only trace is one log line with no tenant or traceback.
- **Auto-merge of major bumps** (`.github/workflows/auto-merge-dependencies.yml:27-35`): the "reject major" guard greps the PR title for a word Renovate's single-package titles never contain. In 12 months, 19 such bumps merged, including rapidfuzz 3→4, pypdf 6→7 and openai 2→3. CI still gates them, and git cannot show who approved.
- **Data fix with wrong target** (`mealie/db/fixes/fix_migration_data.py:90-91`): assigns `original_text` from the normalized column. It runs before every backup, and its failure is swallowed.
- **Error bodies** (`mealie/routes/_base/mixins.py:72-96`): returns `str(exception)` to the client with no production gating.
- **LDAP** (`mealie/core/security/providers/ldap_provider.py:126-128`): no network timeout, and `SERVER_DOWN` is uncaught.
- **`UVICORN_WORKERS`**: documented, but with more than one worker each runs migrations and its own scheduler; the default is 1.
- **Docs**: `faq.md:303` says automatic daily backups exist; `features.md:298` says they were removed.

## Not covered

- The running system: no tests, generator, restore or browser session was executed.
- GitHub settings: branch protection, required checks and who approved bot PRs.
- History before June 2025, including the original intent behind household ownership.
- Library internals were taken from recall, not source: Alembic on unknown revisions, and authlib's OIDC state storage.