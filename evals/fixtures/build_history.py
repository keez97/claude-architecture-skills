#!/usr/bin/env python3
"""Turn a fixture into a git repository with a planned history.

A fixture directory holds:

  tree/          the final state of the codebase
  removed/       files that existed at some point and were later deleted
  history.json   the commit plan

The plan lists commits oldest first. Each names the files it touches. A file
touched by N commits has its lines split into N parts and gains one part per
touch, so the last touch leaves it exactly as in tree/. Intermediate states
are not meant to run; the point is that `git log` shows the planned files
changing together at the planned times.

history.json:

  {
    "authors": {"maya": "Maya Okafor <maya@example.com>"},
    "commits": [
      {"days_ago": 540, "author": "maya", "message": "Project skeleton",
       "files": ["README.md", "app/core/*"]},
      {"days_ago": 500, "author": "maya", "message": "Add task queue",
       "add": ["app/tasks.py"]},
      {"days_ago": 330, "author": "maya", "message": "Remove task queue",
       "delete": ["app/tasks.py"], "files": ["app/main.py"]}
    ]
  }

"files" entries are paths in tree/ or globs over them. "add" and "delete" name
paths in removed/. Dates are relative to the moment of building, so a window
such as "12 months ago" behaves the same whenever the fixture is built.

Usage:  build_history.py FIXTURE_DIR DEST_DIR
"""

import fnmatch
import json
import os
import shutil
import subprocess
import sys
import time

DAY = 86400


def fail(message):
    sys.exit(f"build_history: {message}")


def list_files(root):
    found = []
    for base, _, names in os.walk(root):
        for name in names:
            found.append(os.path.relpath(os.path.join(base, name), root))
    return sorted(found)


def split_parts(lines, count):
    """Split lines into `count` non-empty runs: about half up front, the rest even."""
    if count == 1:
        return [lines]
    if len(lines) < count:
        return None
    first = max(1, min(len(lines) - (count - 1), len(lines) // 2))
    rest, remaining = lines[first:], count - 1
    parts = [lines[:first]]
    for i in range(remaining):
        start = i * len(rest) // remaining
        end = (i + 1) * len(rest) // remaining
        parts.append(rest[start:end])
    return parts


def expand(patterns, tree_files, where):
    chosen = []
    for pattern in patterns:
        matches = [f for f in tree_files if f == pattern or fnmatch.fnmatch(f, pattern)]
        if not matches:
            fail(f"{where}: '{pattern}' matches nothing in tree/")
        chosen.extend(m for m in matches if m not in chosen)
    return chosen


def build(fixture, dest):
    tree = os.path.join(fixture, "tree")
    removed = os.path.join(fixture, "removed")
    with open(os.path.join(fixture, "history.json")) as f:
        plan = json.load(f)
    authors, commits = plan["authors"], plan["commits"]
    tree_files = list_files(tree)

    # Resolve every commit's file list, and count touches per file.
    touches = {f: 0 for f in tree_files}
    for index, commit in enumerate(commits):
        where = f"commit {index + 1} ({commit['message'][:40]})"
        commit["_files"] = expand(commit.get("files", []), tree_files, where)
        for path in commit["_files"]:
            touches[path] += 1
        for path in commit.get("add", []):
            if not os.path.isfile(os.path.join(removed, path)):
                fail(f"{where}: '{path}' is not in removed/")
        if commit["author"] not in authors:
            fail(f"{where}: unknown author '{commit['author']}'")
        if index and commit["days_ago"] > commits[index - 1]["days_ago"]:
            fail(f"{where}: commits must be listed oldest first")

    never = [f for f, n in touches.items() if n == 0]
    if never:
        fail("files in tree/ that no commit touches: " + ", ".join(never))

    parts = {}
    for path, count in touches.items():
        with open(os.path.join(tree, path), "rb") as f:
            data = f.read()
        if b"\0" in data[:8192]:
            if count > 1:
                fail(f"binary file '{path}' can only be touched once")
            parts[path] = [[data]]
            continue
        split = split_parts(data.splitlines(keepends=True), count)
        if split is None:
            fail(f"'{path}' is touched {count} times but has fewer lines than that")
        parts[path] = split

    if os.path.exists(dest) and os.listdir(dest):
        fail(f"destination '{dest}' is not empty")
    os.makedirs(dest, exist_ok=True)

    def git(*args, env=None):
        result = subprocess.run(
            ["git", "-C", dest, *args], capture_output=True, text=True,
            env={**os.environ, **(env or {})},
        )
        if result.returncode != 0:
            fail(f"git {args[0]} failed: {result.stderr.strip()}")

    git("init", "-q", "-b", "main")
    git("config", "commit.gpgsign", "false")

    now = int(time.time())
    progress = {f: 0 for f in tree_files}
    for index, commit in enumerate(commits):
        for path in commit["_files"]:
            progress[path] += 1
            target = os.path.join(dest, path)
            os.makedirs(os.path.dirname(target) or dest, exist_ok=True)
            with open(target, "wb") as f:
                for part in parts[path][: progress[path]]:
                    f.writelines(part)
            shutil.copymode(os.path.join(tree, path), target)
        for path in commit.get("add", []):
            target = os.path.join(dest, path)
            os.makedirs(os.path.dirname(target), exist_ok=True)
            shutil.copy(os.path.join(removed, path), target)
        for path in commit.get("delete", []):
            target = os.path.join(dest, path)
            if not os.path.isfile(target):
                fail(f"commit {index + 1}: cannot delete '{path}', it does not exist")
            os.remove(target)

        name, _, email = authors[commit["author"]].partition(" <")
        # Spread commits through the working day so they don't share a timestamp.
        stamp = f"{now - commit['days_ago'] * DAY - (index * 2713) % 28800} +0000"
        git("add", "-A")
        git(
            "commit", "-q", "--allow-empty", "-m", commit["message"],
            env={
                "GIT_AUTHOR_NAME": name, "GIT_AUTHOR_EMAIL": email.rstrip(">"),
                "GIT_COMMITTER_NAME": name, "GIT_COMMITTER_EMAIL": email.rstrip(">"),
                "GIT_AUTHOR_DATE": stamp, "GIT_COMMITTER_DATE": stamp,
            },
        )

    built = [f for f in list_files(dest) if not f.startswith(".git" + os.sep)]
    if built != tree_files:
        extra = sorted(set(built) - set(tree_files))
        fail("history leaves files that are not in tree/: " + ", ".join(extra))
    for path in tree_files:
        with open(os.path.join(tree, path), "rb") as a, open(os.path.join(dest, path), "rb") as b:
            if a.read() != b.read():
                fail(f"'{path}' does not match tree/ after the last commit")
    return len(commits)


def main():
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    count = build(os.path.abspath(sys.argv[1]), os.path.abspath(sys.argv[2]))
    print(f"Built {count} commits in {sys.argv[2]}")


if __name__ == "__main__":
    main()
