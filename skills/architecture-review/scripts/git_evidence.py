#!/usr/bin/env python3
"""Summarise a repository's change history as evidence for an architecture review.

Read-only. Standard library only. Runs `git log` once over a time window and
reports:

  hotspots       large files that change often
  stable_large   large files with no commits in the window
  module_pairs   modules that keep changing in the same commits
  file_pairs     files in different modules that keep changing together
  change_spread  how many modules a typical commit touches

Co-change is a lead to investigate, not a conclusion. Open both sides and find
the reason before reporting anything.

Usage:
  git_evidence.py [REPO] [--since "12 months ago"] [--json OUT.json]
"""

import argparse
import fnmatch
import json
import os
import statistics
import subprocess
import sys
from collections import Counter, defaultdict
from itertools import combinations

MIN_COMMITS = 50

# Files whose churn says nothing about structure.
NOISE_GLOBS = [
    "*.lock", "package-lock.json", "pnpm-lock.yaml", "go.sum",
    "*.min.js", "*.min.css", "*.map", "*.snap",
    "*.pb.go", "*_pb2.py", "*_pb2_grpc.py", "*.generated.*",
]
NOISE_DIRS = {
    "node_modules", "vendor", "dist", "build", "target", ".next",
    "__pycache__", "__snapshots__", ".terraform",
    # Schema migrations are append-only and always accompany a model change.
    "migrations", "alembic",
}
# Only source code goes into the tables. Manifests, docs, config and data
# churn for reasons (version bumps, releases, translations) that say nothing
# about how the code is structured, and on a real project they drown it out.
CODE_EXTS = {
    ".py", ".js", ".jsx", ".mjs", ".cjs", ".ts", ".tsx", ".vue", ".svelte",
    ".go", ".rs", ".java", ".kt", ".scala", ".rb", ".php", ".cs", ".fs",
    ".c", ".cc", ".cpp", ".h", ".hpp", ".m", ".mm", ".swift", ".dart",
    ".ex", ".exs", ".erl", ".clj", ".hs", ".lua", ".r", ".jl", ".pl",
    ".sql", ".sh", ".tf", ".proto", ".graphql",
}
# A directory holding one of these is a unit its authors already drew a line
# around, so it stays whole as a module unless it dominates the repo.
MANIFESTS = {
    "package.json", "pyproject.toml", "setup.py", "go.mod", "Cargo.toml",
    "pom.xml", "build.gradle", "build.gradle.kts", "Gemfile", "composer.json",
    "mix.exs", "pubspec.yaml",
}
BOT_MARKERS = ("[bot]", "dependabot", "renovate", "github-actions", "greenkeeper")
TEST_DIRS = {"test", "tests", "__tests__", "spec", "specs", "e2e", "testdata", "fixtures"}


def git(repo, *args):
    result = subprocess.run(
        ["git", "-C", repo, "-c", "core.quotepath=off", *args],
        capture_output=True, text=True, errors="replace",
    )
    if result.returncode != 0:
        sys.exit(f"git {' '.join(args[:2])} failed: {result.stderr.strip()}")
    return result.stdout


def is_noise(path, extra_globs):
    parts = path.split("/")
    if any(p in NOISE_DIRS for p in parts[:-1]):
        return True
    name = parts[-1]
    return any(
        fnmatch.fnmatch(name, g) or fnmatch.fnmatch(path, g)
        for g in NOISE_GLOBS + extra_globs
    )


def is_test(path):
    parts = path.split("/")
    if any(p.lower() in TEST_DIRS for p in parts[:-1]):
        return True
    name = parts[-1].lower()
    stem = name.split(".")[0]
    return (
        stem.startswith("test_") or stem.endswith("_test")
        or ".test." in name or ".spec." in name
        or stem.endswith("test") and name.endswith((".java", ".kt", ".cs"))
    )


def is_code(path):
    return os.path.splitext(path)[1].lower() in CODE_EXTS


def is_bot(author):
    return any(marker in author.lower() for marker in BOT_MARKERS)


def count_lines(repo, path):
    try:
        with open(os.path.join(repo, path), "rb") as f:
            data = f.read(2_000_001)
    except OSError:
        return None
    if len(data) > 2_000_000 or b"\0" in data[:8192]:
        return None
    return data.count(b"\n") + (1 if data and not data.endswith(b"\n") else 0)


def directory_at(path, depth):
    parts = path.split("/")[:-1]
    return "/".join(parts[:depth]) if parts else "(root)"


def assign_modules(paths, fixed_depth=None, packages=(), max_share=0.15,
                   max_package_share=0.4, max_depth=4):
    """Map each path to a module: a directory small enough to mean something.

    Top-level directories are the starting point. Any directory holding more
    than `max_share` of the code is split into its subdirectories, repeatedly,
    so a repo with everything under src/, or one with a huge frontend next to
    a small scripts folder, still ends up with modules of comparable size.

    `packages` are directories with their own manifest (a service, a workspace
    package). Those are kept whole up to `max_package_share`, because how one
    service changes with another is the question, and splitting a service into
    its folders would hide it.
    """
    if fixed_depth:
        return {p: directory_at(p, fixed_depth) for p in paths}
    packages = set(packages)
    depth = {p: 1 for p in paths}
    while True:
        modules = {p: directory_at(p, depth[p]) for p in paths}
        sizes = Counter(modules.values())
        changed = False
        for path in paths:
            limit = max_package_share if modules[path] in packages else max_share
            if (
                sizes[modules[path]] > limit * len(paths)
                and depth[path] < max_depth
                and path.count("/") > depth[path]  # it sits in a subdirectory
            ):
                depth[path] += 1
                changed = True
        if not changed:
            return modules


def read_history(repo, since, extra_globs, tracked):
    """Return a list of (author_email, {path: lines_changed}) per commit."""
    out = git(
        repo, "log", "--no-merges", "--no-renames", f"--since={since}",
        "--numstat", "--format=%x01%ae",
    )
    commits = []
    for block in out.split("\x01")[1:]:
        lines = block.split("\n")
        author, files = lines[0], {}
        for line in lines[1:]:
            fields = line.split("\t")
            if len(fields) != 3 or fields[0] == "-":
                continue  # blank line, or a binary file
            path = fields[2]
            # --no-renames shows a move as delete plus add, so a moved file's
            # earlier history sits under a path that no longer exists. Drop it.
            if path in tracked and not is_noise(path, extra_globs):
                files[path] = int(fields[0]) + int(fields[1])
        commits.append((author, files))
    return commits


def percentile(values, pct):
    ordered = sorted(values)
    return ordered[min(len(ordered) - 1, int(len(ordered) * pct))]


def analyse(repo, since, max_files, min_shared, top, depth, extra_globs, force):
    repo = os.path.abspath(repo)
    git(repo, "rev-parse", "--git-dir")
    shallow = git(repo, "rev-parse", "--is-shallow-repository").strip() == "true"
    tracked = {p for p in git(repo, "ls-files").split("\n") if p}

    code = sorted(
        p for p in tracked
        if is_code(p) and not is_noise(p, extra_globs) and not is_test(p)
    )
    loc = {p: n for p in code if (n := count_lines(repo, p)) is not None}
    tests = [p for p in tracked if is_code(p) and not is_noise(p, extra_globs) and is_test(p)]

    raw = read_history(repo, since, extra_globs, tracked)
    human = [c for c in raw if not is_bot(c[0])]
    non_empty = [c for c in human if c[1]]
    kept = [c for c in non_empty if len(c[1]) <= max_files]

    result = {
        "repo": repo,
        "window": since,
        "shallow_clone": shallow,
        "commits_in_window": len(raw),
        "commits_analysed": len(kept),
        "bulk_commits_skipped": len(non_empty) - len(kept),
        "bot_commits_skipped": len(raw) - len(human),
        "source": {
            "files": len(loc),
            "lines": sum(loc.values()),
            "test_files": len(tests),
        },
    }
    if len(kept) < MIN_COMMITS and not force:
        result["status"] = "insufficient_history"
        result["note"] = (
            f"{len(kept)} usable commits in the window; below {MIN_COMMITS} "
            "the tables are mostly noise."
            + (" This is a shallow clone, so history is cut off;"
               " `git fetch --unshallow` would give more." if shallow else "")
        )
        return result
    result["status"] = "ok"

    packages = {
        os.path.dirname(p) for p in tracked
        if os.path.basename(p) in MANIFESTS and os.path.dirname(p)
    }
    module = assign_modules(code, fixed_depth=depth, packages=packages)
    result["modules"] = dict(sorted(Counter(module.values()).items()))

    # Per-file change counts
    file_commits, file_churn = Counter(), Counter()
    file_authors = defaultdict(set)
    for author, files in kept:
        for path, changed in files.items():
            file_commits[path] += 1
            file_churn[path] += changed
            file_authors[path].add(author)

    hotspots = sorted(
        (p for p in loc if file_commits[p]),
        key=lambda p: file_commits[p] * loc[p], reverse=True,
    )[:top]
    result["hotspots"] = [
        {
            "file": p, "commits": file_commits[p], "lines": loc[p],
            "lines_changed": file_churn[p], "authors": len(file_authors[p]),
        }
        for p in hotspots
    ]

    # Large files nobody touched. Skipped bulk commits don't count as touches.
    if loc:
        floor = max(300, percentile(loc.values(), 0.9))
        stable = sorted(
            (p for p in loc if loc[p] >= floor and not file_commits[p]),
            key=lambda p: loc[p], reverse=True,
        )[:top]
        result["stable_large"] = [{"file": p, "lines": loc[p]} for p in stable]
    else:
        result["stable_large"] = []

    # Co-change, over source files only. Tests move with the code they cover,
    # which is expected, so they are left out along with everything non-code.
    file_pairs, module_pairs = Counter(), Counter()
    module_commits = Counter()
    spread = []
    for _, files in kept:
        paths = sorted(p for p in files if p in module)
        if not paths:
            continue
        modules = sorted({module[p] for p in paths})
        spread.append(len(modules))
        module_commits.update(modules)
        module_pairs.update(combinations(modules, 2))
        for a, b in combinations(paths, 2):
            if module[a] != module[b]:
                file_pairs[(a, b)] += 1

    def describe(pairs, totals, key_a, key_b):
        rows = [
            {
                key_a: a, key_b: b, "shared_commits": n,
                # Share of the less-changed side's commits that include the other.
                "share": round(n / min(totals[a], totals[b]), 2),
            }
            for (a, b), n in pairs.items() if n >= min_shared
        ]
        rows.sort(key=lambda r: (r["shared_commits"], r["share"]), reverse=True)
        return rows[:top]

    result["module_pairs"] = describe(module_pairs, module_commits, "module_a", "module_b")
    result["file_pairs"] = describe(file_pairs, file_commits, "file_a", "file_b")

    if spread:
        result["change_spread"] = {
            "median_modules_per_commit": statistics.median(spread),
            "p90_modules_per_commit": percentile(spread, 0.9),
            "share_touching_3_or_more": round(
                sum(1 for s in spread if s >= 3) / len(spread), 2
            ),
        }
    return result


def render(result):
    lines = [
        f"Git evidence for {result['repo']}",
        f"Window: {result['window']}; {result['commits_analysed']} commits analysed, "
        f"{result['bulk_commits_skipped']} bulk and "
        f"{result['bot_commits_skipped']} bot commits skipped"
        + ("; shallow clone, history may be cut off" if result["shallow_clone"] else ""),
        f"Source: {result['source']['files']} files, {result['source']['lines']} lines, "
        f"not counting {result['source']['test_files']} test files or generated, "
        "vendored and non-code files",
    ]
    if result["status"] != "ok":
        lines += ["", "Insufficient history: " + result["note"]]
        return "\n".join(lines)

    sizes = result["modules"]
    largest = sorted(sizes, key=sizes.get, reverse=True)[:6]
    lines += [
        "",
        f"{len(sizes)} modules (directories sized to be comparable). Largest: "
        + ", ".join(f"{m} ({sizes[m]})" for m in largest),
    ]

    lines += ["", "Hotspots (commits x size):"]
    for h in result["hotspots"]:
        lines.append(
            f"  {h['file']}: {h['commits']} commits, {h['lines']} lines, "
            f"{h['authors']} author(s)"
        )

    lines += ["", "Large files with no commits in the window:"]
    for s in result["stable_large"] or [None]:
        lines.append(f"  {s['file']}: {s['lines']} lines" if s else "  none")

    lines += ["", "Modules that change together (shared commits, share of the quieter one):"]
    for p in result["module_pairs"] or [None]:
        lines.append(
            f"  {p['module_a']} <-> {p['module_b']}: {p['shared_commits']}, {p['share']:.0%}"
            if p else "  none above the threshold"
        )

    lines += ["", "Files in different modules that change together:"]
    for p in result["file_pairs"] or [None]:
        lines.append(
            f"  {p['file_a']} <-> {p['file_b']}: {p['shared_commits']}, {p['share']:.0%}"
            if p else "  none above the threshold"
        )

    spread = result.get("change_spread")
    if spread:
        lines += [
            "",
            "Change spread: the median commit touches "
            f"{spread['median_modules_per_commit']:g} module(s); 90% touch "
            f"{spread['p90_modules_per_commit']} or fewer; "
            f"{spread['share_touching_3_or_more']:.0%} touch three or more.",
        ]
    return "\n".join(lines)


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("repo", nargs="?", default=".")
    parser.add_argument("--since", default="12 months ago",
                        help='how far back to look (default: "12 months ago")')
    parser.add_argument("--max-files", type=int, default=50,
                        help="skip commits touching more files than this (default 50)")
    parser.add_argument("--min-shared", type=int, default=5,
                        help="smallest shared-commit count to report a pair (default 5)")
    parser.add_argument("--top", type=int, default=20, help="rows per table (default 20)")
    parser.add_argument("--depth", type=int, default=None,
                        help="fixed directory depth that defines a module "
                             "(default: sized automatically)")
    parser.add_argument("--exclude", action="append", default=[], metavar="GLOB",
                        help="extra path glob to ignore; repeatable")
    parser.add_argument("--force", action="store_true",
                        help=f"print tables even with fewer than {MIN_COMMITS} commits")
    parser.add_argument("--json", metavar="PATH", help="also write the full result as JSON")
    args = parser.parse_args()

    result = analyse(
        args.repo, args.since, args.max_files, args.min_shared, args.top,
        args.depth, args.exclude, args.force,
    )
    if args.json:
        with open(args.json, "w") as f:
            json.dump(result, f, indent=2)
    print(render(result))


if __name__ == "__main__":
    main()
