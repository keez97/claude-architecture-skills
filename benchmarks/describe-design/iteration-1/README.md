# describe-design: first test of the rewritten skill

One case, two runs with the plugin and two without.

**Task.** Document the architecture of the fieldwork fixture (a Python
monolith of about 14,000 lines) for two new engineers, saved in the repo with
diagrams.

**Grading.** Ten checks on the saved document, each judged three times by a
separate model: two kinds of diagram, paths cited, four facts about the
system that a careful reader finds (from the fixture's answer key), a place
where code and the decision records disagree, no recommendations, no invented
figures, unknowns marked. The run's own grading failed because of a setting
that showed the judge file names only; the documents were then judged
directly, and the case has been corrected.

| | Run 1 | Run 2 | Cost | Saved as |
|---|---|---|---|---|
| With the skill (of 10) | 10 | 10 | $4.74, $4.34 | `docs/architecture/ARCHITECTURE.md` |
| Without (of 10) | 10 | 9 | $3.81, $4.29 | `docs/architecture.md` |

**Reading.** These checks show no real difference. Plain Claude documents
this codebase as well as the skill does: same diagrams, same facts, paths
cited. The one failed check was a no-skill document that included
recommendations. What the skill reliably adds is a convention: the file goes
where architecture-review looks for it, and the document describes without
prescribing.

**Limits.** One codebase of moderate size, four documents, and checks that
all four nearly saturate. Nobody compared the documents for readability, and
a much larger repository was not tried.
