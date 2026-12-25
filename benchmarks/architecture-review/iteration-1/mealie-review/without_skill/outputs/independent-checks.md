# Independent checks on this review

Done by separate reviewers who did not know which configuration wrote it.

## Fact-check: 49 claims

- Confirmed: 44
- Partly right: 5
- Wrong: 0
- Could not be checked: 0

Most consequential errors:

- Finding 1 says each route must remember `_require_can_update`. The main recipe write paths are enforced inside RecipeService (recipe_service.py:650, 791, 801); only bulk actions and image/asset routes rely on the hand-called helper, which its own docstring describes as an early check before disk writes.
- Finding 1 says each endpoint has to check payload IDs itself. That holds for plain foreign-key columns, but central guards exist since #8965 (`_keep_scope`, repository_generic.py:98) and #8972 (group-scoped related-row lookups in auto_init.py), both of which the review cites as fixes without noting they are central.
- Finding 2 lists #8509 and #9043 as more 'keep X when the update omits it' fixes. #9043 is frontend-only (instruction-step merging in the editor) and #8509 removes a deliberate clear-on-check rule; only #7785 and `_preserve_omitted_image` fit the pattern.
- Finding 3 calls recipe_crud_routes.py and recipe_service.py the most-changed backend source files. The counts (29, 36) are right, but mealie/core/settings/settings.py has 32 commits and ranks between them.
- 'Two people wrote most of the human commits' is overstated: with translation-sync commits excluded (as the review's own 64% bot figure requires), the top two authors account for about 40% of human commits, not a majority.

## Blind comparison

Rank: 2 of 3. Accuracy 9, importance 7, recommendations 8, actionability 8; total 32 of 40.

Strengths:

- Every number and PR reference I checked was exact (295 route decorators, 62 require(Perm...), 46/22 None call sites, 34 HTTPException in 11 files, 21 vs 5 session.commit, 58 vs 19 useUserApi, six request-counter files, all twelve PR numbers).
- Separates the payload-carried-id class from query scoping, which is what most of the cited fixes actually were.
- Only review to find the recurring omitted-versus-empty update fixes (#9370 confirmed in the diff) and the repeated frontend stale-response race.
- Explicitly declines to start with the deepest problem because of blast radius; first step is test-only.
- Right length: about 50 lines, no padding, assumptions and limits stated up front.

Weaknesses:

- Missed the backup restore ordering problem and the unchecked codegen/type-check seam; it lists generated types under 'what is working'.
- The first change (every mutating route declares a Perm) directly addresses only two of the twelve cited fixes (#8783, #8885); the tenant-id class is left to a one-line follow-up.
- Counting all 46 household_id=None sites as 'see everything' overstates it: many are deliberate group-wide scope.
- Recommendations are brief; the write-path and layering findings have no first step at all.
