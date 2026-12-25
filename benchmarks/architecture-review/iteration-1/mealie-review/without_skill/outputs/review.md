## Architecture review: Mealie

**The structure works against maintainers most where safety is opt-in.** Tenant scoping and permission checks have to be remembered at each call site, and the history shows them being forgotten. I would change that first, starting with a small test-only PR.

### Assumptions
- The clone is shallow: history covers 2025-06-26 to 2026-12-25 (2,542 commits), so I can't see older design decisions.
- I read code and git history only. I did not run the test suite, and I had no access to issues or PR discussion.
- Counts come from greps and subject-line matches, so treat them as approximate.

### 1. Tenant and permission checks are opt-in (change this first)
- **Scoping is by convention.** `RepositoryGeneric._filter_builder` (`mealie/repos/repository_generic.py:88`) adds `group_id`/`household_id` filters only when set, and passing `None` means "see everything". There are 46 `household_id=None` call sites in routes and services, and 22 `group_id=None` in routes, services and core.
- **IDs in request bodies aren't covered.** A scoped repo protects the row you query, not rows a payload refers to. Each endpoint has to check those itself.
- **Recipe permissions are called by hand.** `can_update` lives in `RecipeService` and each route must remember `_require_can_update` (`mealie/routes/recipe/recipe_crud_routes.py:139`).
- **The history shows the cost.** Twelve fixes landed between 2026-10-17 and 2026-11-07, each patching a different site of the same class:
  - #8965: updates could move rows to another group.
  - #8966, #8967, #8968: comments, meal plans and shopping lists accepted another tenant's IDs.
  - #8972: `auto_init` looked up related rows across groups.
  - #8998: bulk actions and asset routes skipped the update check.
  - #8783, #8885: routes were missing permission flags.
  - #8761, #8969, #8974, #8997: the same pattern in migrations, timeline events, explore and SPA metadata.
- **The existing guardrail has a gap.** `tests/integration_tests/test_route_permissions.py` pins the routes that declare a permission, but only about 62 of roughly 295 route decorators do. `Perm.ANY_VALID_USER` exists to mark "open on purpose" and is barely used, so the test can't tell deliberate from forgotten.

**First change:** extend that test so every mutating route must declare a `Perm`, then annotate the rest. It is mechanical, easy to review, and gives you a tour of the whole API. Follow it with one scoped helper for resolving IDs from request bodies, replacing checks like `_require_lists_in_scope`.

### 2. The write path is implicit
- **Updates re-run the constructor.** `BaseMixins.update` calls `__init__` again (`mealie/db/models/_model_base.py:41`), and `auto_init` (42 models) maps dict keys to columns and relationships by reflection.
- **It hides mistakes.** Unknown keys are silently dropped (`auto_init.py:190`), related rows are looked up one query per element, and an omitted field is indistinguishable from an empty one.
- **The result is a recurring "keep X when the update omits it" fix.** #9370 is the clearest example: it adds `keep_omitted_recipe_references` to work around this. #8509, #7785, #9043 and `_preserve_omitted_image` read the same way from their subjects and names.
- **Services can't make multi-step work atomic.** Repositories commit internally: 21 `session.commit()` calls in `repos/` against 5 in `services/`.

This is the deeper problem, but it has the largest blast radius, so I would not start here.

### 3. Layers leak, so the documented pattern doesn't hold
- **Events are published from controllers.** Ten route files dispatch events against four service files, and `recipe_crud_routes.py` repeats the `publish_event` block 11 times. Any non-HTTP caller of a service emits nothing.
- **HTTP concerns sit below the route layer.** `HTTPException` appears 34 times across 11 repo and service files.
- **The recipe controller holds business logic.** At 1,025 lines it contains the scrape and AI creation flows. It and `recipe_service.py` are the most-changed backend source files (29 and 36 commits).

### 4. The frontend has no shared data-fetching layer
- 58 pages and components call `useUserApi()` directly, against 19 composables.
- The same stale-response race was fixed four times in about ten weeks (#8452, #8999, #9350, #9352). Six files now carry their own hand-rolled request counter.
- Module-level caches need a manual registry to reset (`use-clear-composable-caches.ts`).

One shared "latest request wins" composable would be a good second contribution.

### What is working
- Group-scoped repos fail closed when scope is unset (`NotSet` raises), so forgetting scope entirely is caught.
- CI runs the backend tests against both SQLite and Postgres.
- There are 180 backend test files, and the recent fixes I inspected each added tests.
- TypeScript types are generated from the Pydantic schemas.

### Smaller things I noticed
- `RepositoryGeneric.delete_all` builds a delete statement and never executes it. It has no callers, so it is dead code rather than a live bug.
- About 64% of last year's commits are dependency or translation bots, and two people wrote most of the human commits. Review capacity is the scarce resource, which is another reason to start with small, mechanical PRs.