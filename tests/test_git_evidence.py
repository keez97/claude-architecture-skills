"""Checks git_evidence.py against a small repository with a known history.

Run from the repo root:  python3 -m unittest discover tests
"""

import importlib.util
import os
import subprocess
import tempfile
import time
import unittest

SCRIPT = os.path.join(
    os.path.dirname(__file__), "..", "skills", "architecture-review",
    "scripts", "git_evidence.py",
)
spec = importlib.util.spec_from_file_location("git_evidence", SCRIPT)
git_evidence = importlib.util.module_from_spec(spec)
spec.loader.exec_module(git_evidence)

DAY = 86400


class Repo:
    def __init__(self, path):
        self.path = path
        self.run("init", "-q")
        self.run("config", "user.email", "dev@example.com")
        self.run("config", "user.name", "Dev")
        self.run("config", "commit.gpgsign", "false")

    def run(self, *args, env=None):
        subprocess.run(
            ["git", "-C", self.path, *args], check=True, capture_output=True,
            env={**os.environ, **(env or {})},
        )

    def write(self, rel, text):
        full = os.path.join(self.path, rel)
        os.makedirs(os.path.dirname(full), exist_ok=True)
        with open(full, "w") as f:
            f.write(text)

    def append(self, rel, text):
        with open(os.path.join(self.path, rel), "a") as f:
            f.write(text)

    def commit(self, message, days_ago):
        stamp = f"{int(time.time()) - days_ago * DAY} +0000"
        self.run("add", "-A")
        self.run(
            "commit", "-q", "-m", message,
            env={"GIT_AUTHOR_DATE": stamp, "GIT_COMMITTER_DATE": stamp},
        )


def build_known_history(path):
    """orders and billing always change together; users changes alone;
    legacy/big.py is large and untouched; one commit is a bulk reformat."""
    repo = Repo(path)
    repo.write("src/legacy/big.py", "x = 1\n" * 800)
    repo.write("src/orders/service.py", "def place():\n    pass\n" * 400)
    repo.write("src/billing/invoice.py", "def bill():\n    pass\n" * 20)
    repo.write("src/users/profile.py", "def show():\n    pass\n" * 10)
    repo.write("tests/test_orders.py", "def test_place():\n    pass\n")
    repo.write("package-lock.json", "{}\n")
    for i in range(60):
        repo.write(f"src/gen{i % 6}/f{i}.py", "pass\n")
    repo.commit("initial import", days_ago=700)

    day = 300
    for i in range(12):
        repo.append("src/orders/service.py", f"# order change {i}\n")
        repo.append("src/billing/invoice.py", f"# billing change {i}\n")
        repo.append("tests/test_orders.py", f"# test change {i}\n")
        repo.append("package-lock.json", f"// {i}\n")
        repo.commit(f"feature {i}", days_ago=day)
        day -= 3
    for i in range(45):
        repo.append("src/users/profile.py", f"# profile change {i}\n")
        repo.commit(f"profile {i}", days_ago=day)
        day -= 3

    for i in range(60):
        repo.append(f"src/gen{i % 6}/f{i}.py", "# reformatted\n")
    repo.commit("reformat everything", days_ago=day)
    return repo


def analyse(path, **overrides):
    options = dict(
        since="12 months ago", max_files=50, min_shared=5, top=20,
        depth=None, extra_globs=[], force=False,
    )
    options.update(overrides)
    return git_evidence.analyse(path, **options)


class KnownHistory(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        build_known_history(cls.tmp.name)
        cls.result = analyse(cls.tmp.name)

    @classmethod
    def tearDownClass(cls):
        cls.tmp.cleanup()

    def test_counts_commits_and_skips_the_bulk_one(self):
        self.assertEqual(self.result["status"], "ok")
        self.assertEqual(self.result["commits_analysed"], 57)
        self.assertEqual(self.result["bulk_commits_skipped"], 1)

    def test_picks_a_depth_below_src(self):
        self.assertEqual(self.result["module_depth"], 2)

    def test_hotspots_rank_busy_large_code_first(self):
        files = [h["file"] for h in self.result["hotspots"]]
        self.assertEqual(files[0], "src/orders/service.py")
        self.assertNotIn("package-lock.json", files)
        self.assertNotIn("tests/test_orders.py", files)
        self.assertFalse(any(f.startswith("src/gen") for f in files))

    def test_large_untouched_file_is_listed_as_stable(self):
        self.assertEqual(
            self.result["stable_large"], [{"file": "src/legacy/big.py", "lines": 800}]
        )

    def test_modules_that_change_together_are_paired(self):
        self.assertEqual(
            self.result["module_pairs"],
            [{"module_a": "src/billing", "module_b": "src/orders",
              "shared_commits": 12, "share": 1.0}],
        )

    def test_file_pairs_cross_modules_and_leave_out_tests(self):
        self.assertEqual(
            self.result["file_pairs"],
            [{"file_a": "src/billing/invoice.py", "file_b": "src/orders/service.py",
              "shared_commits": 12, "share": 1.0}],
        )

    def test_change_spread(self):
        spread = self.result["change_spread"]
        self.assertEqual(spread["median_modules_per_commit"], 1)
        self.assertEqual(spread["share_touching_3_or_more"], 0.0)

    def test_render_mentions_the_main_facts(self):
        text = git_evidence.render(self.result)
        self.assertIn("src/billing <-> src/orders: 12, 100%", text)
        self.assertIn("src/legacy/big.py: 800 lines", text)


class ThinHistory(unittest.TestCase):
    def test_reports_insufficient_history_instead_of_tables(self):
        with tempfile.TemporaryDirectory() as tmp:
            repo = Repo(tmp)
            for i in range(3):
                repo.write("a.py", f"x = {i}\n")
                repo.commit(f"c{i}", days_ago=10 - i)
            result = analyse(tmp)
            self.assertEqual(result["status"], "insufficient_history")
            self.assertNotIn("hotspots", result)
            self.assertIn("Insufficient history", git_evidence.render(result))

    def test_force_prints_tables_anyway(self):
        with tempfile.TemporaryDirectory() as tmp:
            repo = Repo(tmp)
            for i in range(3):
                repo.write("a.py", f"x = {i}\n")
                repo.commit(f"c{i}", days_ago=10 - i)
            self.assertEqual(analyse(tmp, force=True)["status"], "ok")


class Classification(unittest.TestCase):
    def test_test_files(self):
        for path in ["tests/test_a.py", "pkg/a_test.go", "src/a.test.ts",
                     "src/__tests__/a.ts", "src/a.spec.tsx", "src/FooTest.java"]:
            self.assertTrue(git_evidence.is_test(path), path)
        for path in ["src/latest.py", "src/contest/a.py", "src/attest.ts"]:
            self.assertFalse(git_evidence.is_test(path), path)

    def test_noise_files(self):
        for path in ["yarn.lock", "web/package-lock.json", "node_modules/x/i.js",
                     "api/v1_pb2.py", "static/app.min.js"]:
            self.assertTrue(git_evidence.is_noise(path, []), path)
        self.assertFalse(git_evidence.is_noise("src/lock.py", []))
        self.assertTrue(git_evidence.is_noise("docs/x.md", ["docs/*"]))


if __name__ == "__main__":
    unittest.main()
