# Architecture review: Mealie backend, with a lighter look at the frontend

**Verdict:** the layering is sound and well documented, but tenant scoping, authorization and error mapping are conventions that each query or handler must remember. Most of the security-relevant fix history comes from that, and it is where I would start.

```
Code Organization  ██████░░░░  Good skeleton, leaky edges
API Design         ███████░░░  Consistent; error mapping duplicated
Database/Data      █████░░░░░  Opt-in tenant scoping, magic in models
Security           ██████░░░░  Actively hardened, but reactively
```

## Assumptions and limits

- The clone is shallow: history starts 2025-06-26 (2,542 commits), so "history" means the last 18 months.
- About 1,000 of those commits are Renovate bumps; I excluded dependency and localisation commits from the churn counts.
- I read code and history only. I did not run the test suite or the app.
- I concentrated on the Python backend; the frontend got a size and churn scan, not a design review.
- Counts come from grep and are approximate.

## Findings

| ID | Severity | Finding | Effort |
|----|----------|---------|--------|
| F1 | HIGH | Group/household scoping is opt-in per query | Significant |
| F2 | HIGH | Recipe authorization is split between controller and service | Moderate |
| F3 | MEDIUM | Error mapping is hand-rolled per controller | Moderate |
| F4 | MEDIUM | Layer directions are violated at the edges | Moderate, incremental |
| F5 | MEDIUM | `auto_init` and model constructors hide queries and business rules | Large; contain it rather than rewrite |
| F6 | MEDIUM | The recipe controller and service absorb every feature | Significant |
| F7 | LOW | Generated code is committed but CI does not check it for drift | Quick |

### F1: Tenant scoping is something each query must remember

- **The mechanism:** `mealie/repos/repository_generic.py:88` builds the scope filter only `if self.group_id:`, and each method must call `_filter_builder()` itself. A `None` scope silently means "all tenants".
- **How often scope is widened:** roughly 46 of 73 call sites that construct repositories pass an explicit `None`, mostly in routes.
- **Queries outside repositories:** `recipe_service.py:100-147` checks permissions with raw SQL, and `schema/recipe/recipe.py:414` executes session statements from a Pydantic schema.
- **What history shows:** each of these fixes patched one forgotten path.
  - `f2873227`: bulk update/delete were not scoped to the caller's group/household. The fix was 8 lines in the generic repo.
  - `cf0c0f4f`: updates could move rows to another group or household.
  - `622abec4`: `auto_init` looked up related rows across groups.
  - `e0016032`, `b525154f`, `c8e1f89a`, `3be8f3d8`: the same class of bug in explore, meal plans, shopping lists and migrations.
- **Impact for you:** any new repository method or raw `select` is cross-tenant by default, and nothing fails until someone writes a test for it.

### F2: Recipe authorization lives in two layers

- The service enforces `can_update` in `_pre_update_check` (`recipe_service.py:650`).
- The controller needs its own `_require_can_update` (`recipe_crud_routes.py:139`) because file writes happen before the service check runs.
- `14cfa574` (bulk actions and asset routes missing the check) and `742b498c` (GHSA: ownership on delete) are the result.
- The maintainers already fixed the flag-level half of this well: `require(Perm.X)` in `routes/_base/permissions.py`, a semgrep rule in `.semgrep/authz.yml`, and a route-table test. Per-object checks have no equivalent.

### F3: Error mapping is duplicated and brittle

- `RecipeController.handle_exceptions` (`recipe_crud_routes.py:144`) compares `type(ex) ==` exactly, and is called from 16 `try/except Exception` blocks.
- Any subclass, or an `HTTPException` raised lower down, falls through to the 500 "Unknown Error" branch.
- `HttpRepo.handle_exception` (`routes/_base/mixins.py:74`) is a second mapping, with different status codes (409 versus 400 for integrity errors).
- `41d9334e` ("return a 422 instead of a 500 when a recipe PUT omits the name") is this pattern failing.

### F4: Layer leaks

- **Services import routes:** `shopping_lists.py:11` raises the HTTP `not_found`, and a scheduler task imports `publish_list_item_events` from a controller.
- **Repos import services:** three repositories import `services.query_filter.builder`.
- **Schemas import ORM models:** 18 schema files do, to define `loader_options` (34 definitions).
- **Core imports repos and services:** all the auth providers do.
- **HTTP types below the route layer:** `HTTPException` or other `fastapi` imports appear in about 15 service and repo files.
- **The symptom:** 22 deferred in-function imports working around cycles.

### F5: Models that do work in their constructors

- `db/models/_model_utils/auto_init.py` (250 lines, applied to 43 models) resolves relationships by querying inside `__init__`.
- `db/models/recipe/ingredient.py` is 740 lines, with constructors that take a session and ten attribute event listeners.
- Three of the six commits to `auto_init.py` in this window are fixes for its implicit behaviour (`d204b719`, `d1b02872`, `622abec4`).

### F6: Recipe hotspots

- `recipe_crud_routes.py` (1,025 lines) mixes SSE streaming, scraping, AI import, asset file I/O and CRUD.
- `recipe_service.py` (855 lines) is the most-fixed source file: 22 fix commits, with `test_recipe_crud.py` at 23.
- The five write handlers repeat the same event-publishing block.

## What I would change first

1. **F1, step one:** apply scope inside `_query()` so every repository read starts scoped, and make "all tenants" an explicit named opt-out instead of `None`.
2. **F1, step two:** add a semgrep rule banning bare `select(self.model)` and `session.execute` outside `mealie/repos`. The project already runs semgrep, so this fits existing practice.
3. **F3:** it is cheap and removes noise before touching the recipe controller.
4. **F2:** move the permission check to a dependency that runs before any I/O.
5. **F6 and F4:** these become mechanical once the above are in. Start by moving `query_filter` into `repos`, which is a pure move.

F1 is the risky one, because scoping changes can hide rows. Do it one repository per PR, and extend `tests/multitenant_tests` first: it is a single 374-line file today.

```python
# BEFORE — repository_generic.py:80-96: scope is a separate, optional step
def _query(self, override_schema=None, with_options=True):
    q = select(self.model)
    ...
def _filter_builder(self, **kwargs):
    dct = {}
    if self.group_id:
        dct["group_id"] = self.group_id
```

```python
# AFTER (sketch) — scope is part of the base query; widening is explicit
def _query(self, override_schema=None, with_options=True, *, scope: Scope | None = None):
    q = select(self.model)
    for column, value in (scope or self.scope).criteria(self.model):
        q = q.where(column == value)
    ...
# call sites that need everything say so:
repos = get_repositories(session, scope=Scope.all_groups())
```

```python
# BEFORE — recipe_crud_routes.py, 16 times
try:
    recipe = self.service.delete_one(slug)
except Exception as e:
    self.handle_exceptions(e)

# AFTER — registered once in app.py; handlers lose the try/except
@app.exception_handler(exceptions.PermissionDenied)
async def _(request, exc):
    return JSONResponse(status_code=403, content=ErrorResponse.respond(...))
```

## What is working

- **Documented conventions:** `AGENTS.md` describes the controller/service/repository pattern and the schema suffix convention (`XCreate`, `XOut`, `XDraft`), and the code mostly follows it.
- **Permissions made structural:** `c935e04f`, `c701777c` and `a2149447` declared route permissions, tested them against real users, then enforced them with a lint rule. That is the template for F1.
- **Outbound HTTP in one place:** `pkgs/safehttp` centralises it, so the SSRF hardening had a single place to land.
- **Test volume:** about 44k lines of tests against 46k of application code, with integration tests that exercise real routes.
- **Typing discipline:** only about 85 `type: ignore` comments across the backend.