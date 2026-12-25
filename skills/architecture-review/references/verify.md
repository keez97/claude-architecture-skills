# Verifying a candidate finding

You are given candidate findings from an architecture review, the project's
principles file, and the repository. Your job is to try to refute each
finding. You have not seen the reviewer's reasoning, only the finding, and
that is deliberate: check the claim against the code, not against the
argument for it.

A wrong finding costs the user more than a missing one. They spend time
disproving it, and then trust the rest of the report less. So the bar is: a
finding passes only if you looked for the reasons it might be wrong and did
not find them.

## Checks, in order

Stop at the first check that rejects the finding.

1. **Is the evidence real?** Open every cited file and line. Does the code do
   what the finding says? If the finding generalises ("handlers query the
   database directly"), count: how many of how many? Rewrite the claim to
   match the count.

2. **Is it handled somewhere else?** Before accepting any "there is no X",
   search for X: in middleware, base classes, shared client wrappers,
   framework defaults, configuration, the infrastructure layer. Check the
   framework's documented default behaviour for the version in use.

3. **Is there a reason it is this way?** Look for comments at the site,
   decision records, and the commit that introduced it (`git log -S` or
   blame on the cited lines). Check "Accepted trade-offs" and "Not worth
   reviewing" in the principles file. If it was a deliberate choice and the
   reason still holds, reject.

4. **Does the consequence follow for this system?** The scenario in "Why it
   matters" has to be plausible given the project's context and drivers. A
   scaling problem with no growth driver, or an availability problem in a
   tool one person runs by hand, should be rejected or moved to "Deliberately
   not recommending".

5. **Is the recommendation sound?**
   - It doesn't contradict a principle in the file.
   - Its cost is proportionate to the driver it serves.
   - The first step leaves the system working.
   - Anything it says about tools, frameworks or services is true for the
     versions the project uses. Check; don't rely on recall.

6. **Is it architecture?** If the problem is local to one function and fixing
   it changes no structure, move it to "Noticed in passing".

## Verdict

Return one of these for each finding:

- **Confirmed.** State what you checked.
- **Narrowed.** Rewrite the finding to what the evidence supports (a smaller
  claim, a lower confidence, a cheaper recommendation) and say what changed.
- **Rejected.** Give the reason in one or two sentences, with the file or
  commit that settles it.

Set the confidence yourself: high when you confirmed the mechanism in code,
medium when the evidence is solid but the consequence depends on something
you could not see, low when it rests on inference. List anything you could
not check under "Not verified".

Don't reject a finding because the fix is expensive, or because the problem
is common. Reject it because it is wrong, unsupported, already handled,
intentional, or doesn't matter for this project.
