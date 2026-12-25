# Moving code between files

Splitting a large file or moving code between modules looks mechanical and is
where structural work most often goes wrong. It changes every import that
pointed at the old location, and a careless split can leave function bodies
separated from their declarations with nothing to show for it until the
build runs. This protocol exists because a split of a 2,900-line TypeScript
API client by line ranges destroyed a working frontend.

The principle: **the original file stays intact and in use until every new
file builds and every import resolves.**

## Before starting

- Read the whole file, not a sample.
- List everything it exports, including any default export, and who imports
  each.
- Write down the plan: each target file and exactly which units go into it.
- Start from a clean working tree and a passing build.

## Rules

1. **Move whole units.** A unit is a complete function, class, type or
   constant with its body. Never cut by line numbers, and never find the
   boundaries with a text search: the same text can occur in a comment, a
   string or a nested scope.
2. **Write, verify, then delete.** Create the new file with the moved code
   and its imports. Check that it builds on its own and that the whole
   project builds. Only then remove the code from the original, and build
   again.
3. **Keep importers working.** Re-export the moved names from the original
   location (or an index file), so that no consumer has to change in the same
   step. In TypeScript, `export *` does not forward a default export; add it
   explicitly. Updating importers to the new paths is a separate, later step.
4. **Small rounds.** Move a few units per round, starting with the ones that
   depend on nothing else in the file (types, constants, pure helpers).
   Build, run the tests and commit after each round.
5. **If a round breaks the build**, go back to the last commit instead of
   repairing several half-moved files. Then redo the round in smaller pieces.

## When not to split

A large file is not a problem by itself. Leave it alone when it is one
coherent thing, when it rarely changes, when splitting would create a cycle
between the new files, or when there is no build or test run to tell you
whether the split worked. A large file that works is better than a dozen
small ones that don't.
