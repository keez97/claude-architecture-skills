# Architecture review: Mealie (whole repo)

## Verdict

The structure is sound and the right size for a self-hosted household app. The layering is light, the scheduler and event bus run in-process, and upgrade testing is strong. Where it works against maintainers, the cause is nearly always the same: an important rule is held up by a hand-kept list or by reviewer attention instead of by a check. The most serious case is backup restore, which drops the live database before it knows the backup can be loaded. I would fix that first; it is a small change.

## Basis

- **Depth:** four parallel lens reviews (boundaries, data, failure/ops, fit), with every candidate finding then handed to a separate verifier whose job was to refute it. One finding (F8) I checked myself.
- **Nothing was executed.** The sandbox is read-only with no dependencies installed, so every claim comes from reading code and git history.
- **Git evidence:** available, but history starts at a squash commit (`af274bf4`, June 2025). The 12-month window has 880 human commits; 869 bot commits were skipped.
- **Principles file:** I wrote `docs/architecture/principles.md` (untracked, not committed). It records the drivers below so a maintainer can correct them.

Assumed drivers, most important first — nobody was available to confirm them:

1. **D1 — Ease of contribution and review.** Occasional contributors can change things correctly and a few maintainers can review cheaply. The top hotspot files each had 11–14 authors in 12 months.
2. **D2 — Data safety.** Self-hosters' data survives upgrades and backup/restore on both SQLite and Postgres.
3. **D3 — Tenant isolation.** Group and household boundaries hold.
4. **D4 — Operational simplicity.** One container, no external broker or worker.
5. **D5 — Household scale.** No growth driver.

Other assumptions:
- `UVICORN_WORKERS` above 1 is not a supported configuration.
- Third-party API consumers are a minor driver.
- The looser layering rule the code follows (controller → repo for plain CRUD, service when there is logic) is the intended one, not the stricter wording in `CLAUDE.md`.

## Findings

```
F1 · A failed restore leaves an empty database, and Postgres has no way back     confidence: high
Evidence        mealie/services/backups_v2/backup_v2.py:95-131 checks only the zip layout, then
                drop_all() (:120), then restore (:126), then rmtree + copy of the data dir (:87).
                drop_all commits in its own transaction (alchemy_exporter.py:267); the alembic
                upgrade to the backup's revision (:213) runs after it.
                Pre-restore copy is SQLite only (:34-39); _postgres() is `pass` (:41-42), and
                nothing restores the SQLite copy on failure.
                The guard was started and never wired: BackupContents.schema_version()
                (backup_file.py:57) has no callers; BackupSchemaMismatch (backup_v2.py:15) is
                caught at routes/admin/admin_backups.py:115 but never raised.
                docs/.../usage/backups-and-restoring.md says a mismatched restore "will throw an
                error and alert the user". The code does not.
                Second hand-kept list: the Postgres sequence reset (alchemy_exporter.py:232-248)
                names 15 tables; 18 have integer ids. Missing: recipe_note_ref_link (b386e728),
                ai_provider_headers, ai_provider_params (c3f87736). The sibling datetime list has
                a guard test (test_alchemy_exporter.py:21); this one has none.
Why it matters  D2. A self-hoster restores a backup taken on a newer version: tables are dropped,
                the upgrade fails on an unknown revision, the route returns 500, and the instance
                is empty. Separately, after a successful Postgres restore the first insert into
                one of the three unlisted tables can collide with a restored id.
Recommendation  Validate before destroying. First step: before drop_all(), compare
                schema_version() with the revisions alembic knows and raise the existing
                BackupSchemaMismatch; the route already handles it. Then add a guard test that
                every integer-id table is in the sequence list (it fails today naming three
                tables). Later, take an automatic backup before dropping on Postgres.
Cost / risk     Local to backups_v2. The pre-check must tolerate an empty alembic_version.
Not verified    Behaviour on a live Postgres; whether the sequences really collide.
```

```
F2 · Tenant isolation is applied per query and per caller, and it keeps being missed     confidence: high
Evidence        Scoping is a helper each query calls: _filter_builder
                (mealie/repos/repository_generic.py:88-96). Generic create (:186) writes whatever
                group_id the payload carries; only update paths are protected (_keep_scope).
                An omitted scope raises, but an explicit None means "all tenants" (:556, :573):
                23 call sites pass group_id=None, 34 more pass only household_id=None.
                Seven missing-scope fixes between 2026-07-18 and 2026-11-07: f2873227, cf0c0f4f
                (repo scoping); c8e1f89a, b525154f, 622abec4, ab0c8d60 (a payload carrying
                another tenant's id for a related row); 3be8f3d8 (imports).
                tests/multitenant_tests covers 5 entities; repository_factory.py exposes 43
                repos. Other cross-tenant tests are hand-written per endpoint, mostly added by
                the fixes themselves.
Why it matters  D3 and D1. CLAUDE.md says repositories "automatically filter by group/household
                context"; that holds for inherited reads only. A contributor adding a custom
                query or a nested-payload write gets no failure when the filter is missing, and
                a reviewer has to spot an absence.
Recommendation  First step (tests only): extend the multitenant harness to iterate every scoped
                repo and assert a second group or household sees and changes nothing. Then
                replace group_id=None with a named unscoped constructor so the 23 sites are
                greppable. The payload-reference class needs its own step: validate related ids
                against the caller's scope in one place.
Cost / risk     The harness will probably surface real gaps. Admin and init paths rely on
                unscoped repos and need the named constructor first.
Not verified    Whether any current endpoint is exploitable; the Create schemas were not audited.
```

```
F3 · Nothing checks that generated types are fresh or that the frontend type-checks     confidence: high
Evidence        29 of 59 human commits touching mealie/schema in 12 months also touch
                frontend/app/lib/api/types; it is the main cross-stack seam.
                No workflow regenerates and diffs: across all 18 workflows, mise.toml and
                pre-commit, the generator runs only for locales (locale-sync.yml).
                No vue-tsc or `nuxt typecheck` anywhere; test-frontend.yml runs eslint and
                vitest. CLAUDE.md:139 says "All code must pass type checking".
                The "never edit" directory holds a hand-written file (types/activity.ts) and two
                orphans with a generated header and no importers (events.ts, static.ts).
Why it matters  D1. A contributor changes a Pydantic schema and skips `mise run dev:generate`,
                or misuses a field in a .vue file: CI is green either way. CLAUDE.md asks
                reviewers to check generated files by eye.
Recommendation  First step: a CI job that runs the type and schema generators and fails on
                `git diff --exit-code`. Generation was made deterministic in da1cf9dc. Then add
                type-checking as a non-blocking job to count the backlog before enforcing it.
                Delete the two orphans and move activity.ts out.
Cost / risk     The job needs Python and Node together. A type-check gate may expose a backlog
                (noImplicitAny is off).
Not verified    Whether HEAD is drifted (one reviewer's field-name comparison found none) and
                how many type errors exist. No "forgot codegen" fix appears in history, so this
                is review cost and latent risk, not a recorded incident.
```

```
F4 · Recipe side effects live in HTTP controllers, so bulk and background paths skip them     confidence: high
Evidence        36 publish_event call sites in 8 controller files; none in request-path services.
                11 are in mealie/routes/recipe/recipe_crud_routes.py, the top backend hotspot
                (20 commits, 11 authors, 1025 lines).
                Single delete publishes recipe_deleted (:848); bulk delete
                (bulk_actions.py:71-77 → RecipeService.delete_many) publishes nothing. Neither
                do migrations (_migration_base.py:229) or the bulk scraper
                (recipe_bulk_scraper.py:114).
                A scheduler task imports a controller module to reuse event logic:
                scheduler/tasks/delete_old_checked_shopping_list_items.py:7.
                Commit 525750bc had to patch the same tools block in both the controller and
                the bulk scraper.
Why it matters  D1 and the stated "controllers delegate to services". A new way to create or
                change a recipe has no single place that guarantees notifiers and webhooks fire.
Recommendation  First step: move publish_list_item_events from controller_shopping_lists.py:41
                into mealie/services/household_services and import it from there; behaviour is
                unchanged and the services → routes import goes. Then decide, per bulk path,
                whether it should emit, and move recipe publication behind RecipeService.
Cost / risk     Bulk paths starting to emit means new notifier and webhook traffic for
                self-hosters; that is a product decision, not a refactor.
Not verified    Whether silence on bulk and migration paths is intended; nothing in the repo
                says so, and migration-guide.md:15 implies the opposite.
```

```
F5 · Services and repos raise HTTP errors, and each controller maps domain errors itself     confidence: medium
Evidence        24 HTTP raises below the route layer (16 in 7 service files, 8 in 5 repo files).
                shopping_lists.py:11 imports not_found from routes.
                recipe_crud_routes.py:296-303 reads an HTTPException's detail to recover a
                parser error; its own mapper (:144-183) matches exact types and sends the rest
                to 500 (comment at :894).
                mealie/core/exceptions.py has 12 domain classes, but the only app-level handler
                is for request validation (routes/handlers.py:24).
                Fix commits of this shape: 41d9334e (500 → 422 needed a class, a raise and a new
                branch), b377b394 (500 → 404), 26924ab0.
Why it matters  D1. Whether a service error becomes the right status or a 500 depends on which
                controller wrapper calls it, so a reviewer has to trace it per endpoint.
Recommendation  First step: register app-level handlers for NoEntryFound (404) and
                PermissionDenied (403), then change the two not_found() raises in
                shopping_lists.py to NoEntryFound.
Cost / risk     Bodies must keep the detail.message shape the frontend toasts read. Any
                currently-uncaught 500 becomes a 404 or 403.
Not verified    How many un-wrapped paths can raise today.
```

```
F6 · Major dependency bumps pass the "reject major" gate and are set to auto-merge     confidence: high (mechanism), medium (effect)
Evidence        .github/workflows/auto-merge-dependencies.yml:31 rejects only titles matching
                (major|breaking). Single-package majors are titled "update dependency X to vN".
                Of 775 Renovate commits in 12 months, 21 are "to vN" without "major"; 9 are
                runtime Python packages (openai 2→3, apprise 1→2, pypdf 6→7, rapidfuzz 3→4).
                renovate.json labels every PR `dependencies`, and limits its own automerge to
                patch/minor, so the intent is clear.
                471680a7 widened the allowed paths to .github/workflows/.
Why it matters  D1 and D2. Half of all commits are bots; for those, CI is the only review, and
                the one rule meant to send breaking upgrades to a person does not fire.
Recommendation  First step: a Renovate packageRule that labels major updates, and an early exit
                in the workflow when that label is present.
Cost / risk     Two config edits. Majors queue for maintainers, which is the stated intent.
Not verified    Whether those 21 were merged by the workflow or by hand, and which checks
                branch protection requires.
```

```
F7 · Each frontend cache must be hand-added to one of two logout lists; one is missing     confidence: high (mechanism), medium (severity)
Evidence        Logout calls clearAllStores (composables/store/index.ts:23-33, 9 entries) and
                clearComposableCaches (use-clear-composable-caches.ts, 6 entries) from
                use-auth-backend.ts:173-176. The second list was created by 3ddb47ac, "clear
                cached recipe actions on logout to prevent cross-user leak".
                use-mealplan-rules.ts:55-57 caches household rules at module scope; its reset
                is called only from a test. Local-auth logout uses router.push, so the state
                survives.
                pages/household/mealplan/settings.vue:132-177 edits rules without refreshing
                that cache, which GroupMealPlanEntryDialog.vue:185 reads.
Why it matters  D3 and D1. The same leak was fixed once and recurred with the next cache. The
                more visible effect is staleness: rule edits don't reach the meal-plan dialog
                until a reload.
Recommendation  First step: a registerCacheReset(fn) helper that logout iterates; register the
                mealplan-rules reset through it, then have the store factory self-register.
Cost / risk     Low. Blast radius today is one dialog.
Not verified    Not run in a browser.
```

```
F8 · Response fields are removed in `fix:` commits with nothing marking the contract change     confidence: medium
Evidence        0afeeb34 removes cookTime and ec3e0305 removes lastMade from the generated
                types. No commit in 12 months carries a `!` marker or mentions "breaking".
                maintainers.md states a strict semver policy.
Why it matters  Rests on the project's own semver statement, not on a confirmed driver. Anyone
                with a script or integration sees a field vanish in a minor release.
Recommendation  First step, after F3: a PR-lint step that applies the existing
                `breaking-change` label when property lines are deleted under lib/api/types.
Cost / risk     False positives on renames. It prompts; it blocks nothing.
Not verified    Whether release notes called these out.
```

## Suggested order

1. **F1 first.** It is the only finding where a user loses data, the fix is a few lines using an exception and a method that already exist, and it makes the docs true. It is also a good first PR for a new regular contributor.
2. **F3's drift check next.** It changes no product code, and F8 depends on the generated types being trustworthy.
3. **F2's test harness.** Tests only, and it will show how large the real gap is before anyone redesigns scoping.
4. **F6.** Two config edits, independent of everything else.
5. **F5, then F4.** F5's handlers remove the `routes` import that F4's first step also touches; do them together. The rest of F4 needs a maintainer decision about bulk events.
6. **F7** whenever someone is next in the composables.

## Deliberately not recommending

- **A transaction wrapper for multi-step creates.** Every repository write commits on its own (21 commits in `mealie/repos`), so group creation is four separate commits. No partial-write incident appears in history, so the cost is latent.
- **Making the model constructor reject unknown fields.** `auto_init.py:190-192` silently skips them, but the update path round-trips whole output schemas and depends on that. A test listing unmatched fields would be cheap; no bug of this kind is recorded.
- **Multi-worker support.** Each worker would run migrations and its own scheduler, so scheduled webhooks would fire once per worker. The default is 1 and the docs say to leave it. A one-line doc note that correctness, not just memory, is the reason would do.
- **A reconcile job for stuck import reports.** A restart mid-import leaves the report "in progress", but users can delete it and the imported recipes persist.
- **Rewriting old migrations that import live code.** Six do; CI replays nine real backups through the chain on both engines and catches crashes. A lint rule for new migrations would be proportionate, since `642c826f` had to edit a 2023 migration after a model move.
- **Forcing every controller through a service.** 21 of 50 controller files go straight to repositories for plain CRUD, and they are small. Fix the wording in `CLAUDE.md` instead.
- **Splitting `settings.py`.** It has 22 commits from 14 authors, but each adds one setting; it is one cohesive surface.
- **A broker, worker or delivery retries for notifications.** Nothing at household scale asks for them.

## Worth preserving

- **Restore tests on real data.** Nine anonymised backups from older versions are replayed through the migrations on SQLite and Postgres (`test_backup_v2.py:236-300`).
- **The datetime-column guard test** (`test_alchemy_exporter.py:21`). It is the pattern F1 and F2 should copy.
- **Declared route permissions.** `require(Perm.X)`, the expected-route table in `test_route_permissions.py`, and the semgrep rules in `.semgrep/authz.yml`.
- **The scope sentinel.** A repository cannot be constructed without stating a group or household scope.
- **`mealie/pkgs/safehttp`** as the single place for outbound timeouts and allow/deny lists; every outbound call site checked sets a timeout.
- **The end-to-end workflow** that builds and boots the production image on every PR.
- **The schema suffix convention**, applied in one commit (`1f18a45e`) and not half-migrated; 243 of 244 Vue files use `<script setup>`.

## Noticed in passing

- `RepositoryGeneric.delete_all` builds a delete statement and never executes it (`repository_generic.py:302-304`); no callers found.
- `controller_tags.py:132` and `controller_tools.py:77` return `get_one` without a None check, the same shape as the 500 fixed in `b377b394`.
- The LDAP connection sets no network timeout (`ldap_provider.py:124-132`).
- The SQLite pre-restore copy is named by date only, so a second restore on the same day overwrites the first (`backup_v2.py:38-39`).
- The post-webhooks task keeps its window in a module global, so a restart drops any webhook scheduled between the last run and the restart (`post_webhooks.py:21-35`).
- `update_many` and `patch_many` call the service outside the error wrapper the single-item routes use (`recipe_crud_routes.py:748`, `:796`).

## Not covered

- Anything requiring execution: a live restore, a type-check run, the generator, browser behaviour.
- GitHub settings (branch protection, required checks) and the issue tracker.
- History before June 2025.
- Frontend component structure beyond the caches and API types; security review of individual endpoints; the 26 non-recipe event publish sites.