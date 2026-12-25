# Lens: boundaries and dependencies

**Question to answer:** is the system divided along the lines where it
actually changes, and do the dependencies between the parts match the
structure the project claims to have?

A boundary is good when a typical change stays inside it. That is something
you can check against history and imports, so check it; don't judge
boundaries by how tidy the directory tree looks.

## Evidence to collect

1. **The real dependency picture.** For each module in the map, list what it
   imports from other modules. Use a language tool if the project already has
   one installed (for example `madge`, `pydeps`, `go list -deps`); otherwise
   search the import statements. Note cycles, and note imports that reach into
   another module's internals when a public entry point exists.

2. **Claimed versus actual.** Compare that picture with the structure the
   project says it has: directory names, the principles file, architecture
   docs. A "service layer" that route handlers bypass in most places is the
   kind of gap that matters. Count it: how many of how many.

3. **Co-change pairs** from the git evidence. For each pair that crosses a
   module boundary, open both files and find the reason they move together:
   a shared type defined in neither, duplicated logic, one feature split
   across layers, an abstraction that leaks. If you can't find a reason, it is
   not a finding.

4. **Change spread.** Pick three recent commits that added a feature (not
   refactors or dependency bumps) and list the modules each touched. Ask
   whether the spread is inherent to the feature or a product of the
   structure.

5. **Hotspots.** Read the top few. A file can be large and busy because it is
   one cohesive thing that is actively developed, which is fine. Or it can be
   a place where unrelated concerns pile up. The commit messages that touch it
   tell you which: unrelated reasons for change means the latter.

6. **Shared buckets.** Look inside `utils`, `common`, `shared`, `helpers` and
   similar. List who imports them and whether the contents belong together or
   are just things nobody found a home for.

## What a good finding looks like here

It names a specific boundary, shows with counts or commits that changes
regularly cross it, explains the mechanism (what exactly ties the two sides
together), and proposes moving one specific thing.

## Don't report

- File length, naming or directory layout as such. Report them only as
  evidence for a cost someone actually pays.
- A large file that the git evidence shows nobody touches. That is a candidate
  for "Deliberately not recommending".
- Dependency cycles inside a single small module, unless they block something.
- "Consider splitting X into Y and Z" without the co-change or import evidence
  showing that the split matches how the code changes.
