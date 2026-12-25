"""Checks the fixture history builder on a tiny plan.

Run from the repo root:  python3 -m unittest discover tests
"""

import importlib.util
import json
import os
import subprocess
import tempfile
import unittest

SCRIPT = os.path.join(os.path.dirname(__file__), "..", "evals", "fixtures", "build_history.py")
spec = importlib.util.spec_from_file_location("build_history", SCRIPT)
build_history = importlib.util.module_from_spec(spec)
spec.loader.exec_module(build_history)


def write(root, rel, text):
    full = os.path.join(root, rel)
    os.makedirs(os.path.dirname(full), exist_ok=True)
    with open(full, "w") as f:
        f.write(text)


def log(dest, *args):
    return subprocess.run(
        ["git", "-C", dest, "log", *args], capture_output=True, text=True, check=True
    ).stdout


class BuildHistory(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.fixture = os.path.join(self.tmp.name, "fixture")
        self.dest = os.path.join(self.tmp.name, "dest")
        write(self.fixture, "tree/app/a.py", "".join(f"a{i}\n" for i in range(10)))
        write(self.fixture, "tree/app/b.py", "b0\nb1\n")
        write(self.fixture, "tree/README.md", "hello\n")
        write(self.fixture, "removed/app/old.py", "old\n")

    def tearDown(self):
        self.tmp.cleanup()

    def plan(self, commits):
        write(self.fixture, "history.json", json.dumps({
            "authors": {"m": "Maya Okafor <maya@example.com>"},
            "commits": commits,
        }))

    def test_replays_plan_and_ends_at_the_tree(self):
        self.plan([
            {"days_ago": 400, "author": "m", "message": "start",
             "files": ["README.md", "app/a.py"], "add": ["app/old.py"]},
            {"days_ago": 200, "author": "m", "message": "grow", "files": ["app/*"]},
            {"days_ago": 100, "author": "m", "message": "drop old",
             "files": ["app/a.py"], "delete": ["app/old.py"]},
        ])
        self.assertEqual(build_history.build(self.fixture, self.dest), 3)

        with open(os.path.join(self.dest, "app/a.py")) as f:
            self.assertEqual(f.read(), "".join(f"a{i}\n" for i in range(10)))
        self.assertFalse(os.path.exists(os.path.join(self.dest, "app/old.py")))
        self.assertEqual(log(self.dest, "--format=%s").split(), ["drop", "old", "grow", "start"])
        self.assertEqual(log(self.dest, "--format=%an <%ae>", "-1").strip(),
                         "Maya Okafor <maya@example.com>")
        # a.py is touched by all three commits, b.py by one.
        self.assertEqual(len(log(self.dest, "--format=%h", "--", "app/a.py").split()), 3)
        self.assertEqual(len(log(self.dest, "--format=%h", "--", "app/b.py").split()), 1)
        self.assertEqual(len(log(self.dest, "--format=%h", "--since=6 months ago").split()), 1)

    def test_rejects_a_plan_that_leaves_a_file_out(self):
        self.plan([{"days_ago": 1, "author": "m", "message": "x", "files": ["README.md"]}])
        with self.assertRaises(SystemExit) as raised:
            build_history.build(self.fixture, self.dest)
        self.assertIn("no commit touches", str(raised.exception))

    def test_rejects_more_touches_than_lines(self):
        self.plan([
            {"days_ago": 3, "author": "m", "message": "1", "files": ["README.md", "app/*"]},
            {"days_ago": 2, "author": "m", "message": "2", "files": ["README.md"]},
        ])
        with self.assertRaises(SystemExit) as raised:
            build_history.build(self.fixture, self.dest)
        self.assertIn("fewer lines", str(raised.exception))


if __name__ == "__main__":
    unittest.main()
