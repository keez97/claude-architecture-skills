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

    def test_splits_src_into_its_subdirectories(self):
        modules = self.result["modules"]
        self.assertNotIn("src", modules)
        self.assertEqual(modules["src/orders"], 1)
        self.assertEqual(modules["src/gen0"], 10)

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


class Noise(unittest.TestCase):
    """Things that churn on real projects without saying anything about structure."""

    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        repo = Repo(cls.tmp.name)
        repo.write("api/handlers.py", "def handle():\n    pass\n" * 50)
        repo.write("web/page.ts", "export const page = 1\n" * 50)
        repo.write("pyproject.toml", "[project]\n")
        repo.write("docs/install.md", "# Install\n")
        repo.write("api/migrations/0001_init.py", "x = 1\n" * 400)
        repo.commit("start", days_ago=300)
        day = 200
        for i in range(30):
            repo.append("pyproject.toml", f"# dep {i}\n")
            repo.append("docs/install.md", f"version {i}\n")
            repo.commit(f"release {i}", days_ago=day)
            day -= 2
        for i in range(30):
            repo.append("api/handlers.py", f"# change {i}\n")
            repo.commit(f"api work {i}", days_ago=day)
            day -= 2
        repo.run("config", "user.email", "49699333+dependabot[bot]@users.noreply.github.com")
        for i in range(20):
            repo.append("api/handlers.py", f"# bump {i}\n")
            repo.append("web/page.ts", f"// bump {i}\n")
            repo.commit(f"bump dependency {i}", days_ago=day)
            day -= 1
        cls.result = analyse(cls.tmp.name)

    @classmethod
    def tearDownClass(cls):
        cls.tmp.cleanup()

    def test_reports_how_much_source_there_is(self):
        self.assertEqual(self.result["source"], {"files": 2, "lines": 220, "test_files": 0})

    def test_bot_commits_are_skipped(self):
        self.assertEqual(self.result["bot_commits_skipped"], 20)
        self.assertEqual(self.result["module_pairs"], [])
        self.assertEqual(self.result["file_pairs"], [])

    def test_only_source_code_is_ranked(self):
        commits = {h["file"]: h["commits"] for h in self.result["hotspots"]}
        # 30 human changes plus the initial commit; the 20 bot bumps don't count.
        self.assertEqual(commits, {"api/handlers.py": 31, "web/page.ts": 1})

    def test_migrations_are_not_listed_as_large_untouched_files(self):
        self.assertEqual(self.result["stable_large"], [])


class Modules(unittest.TestCase):
    def test_large_directories_are_split_and_small_ones_kept(self):
        paths = (
            [f"backend/services/s{i}.py" for i in range(30)]
            + [f"backend/routes/r{i}.py" for i in range(30)]
            + [f"frontend/app/components/c{i}.vue" for i in range(30)]
            + [f"scripts/tool{i}.sh" for i in range(5)]
            + ["backend/main.py"]
        )
        modules = git_evidence.assign_modules(paths)
        self.assertEqual(modules["backend/services/s0.py"], "backend/services")
        self.assertEqual(modules["backend/main.py"], "backend")
        self.assertEqual(modules["scripts/tool0.sh"], "scripts")
        self.assertEqual(modules["frontend/app/components/c0.vue"], "frontend/app/components")

    def test_a_package_with_its_own_manifest_stays_whole(self):
        paths = (
            [f"services/orders/src/routes/r{i}.ts" for i in range(10)]
            + [f"services/orders/src/s{i}.ts" for i in range(10)]
            + [f"services/stock/src/s{i}.ts" for i in range(20)]
            + [f"web/src/pages/p{i}.tsx" for i in range(30)]
            + [f"web/src/lib/l{i}.ts" for i in range(30)]
        )
        packages = {"services/orders", "services/stock", "web"}
        modules = git_evidence.assign_modules(paths, packages=packages)
        # 20% each: over the ordinary limit, kept whole because they are packages
        self.assertEqual(modules["services/orders/src/routes/r0.ts"], "services/orders")
        self.assertEqual(modules["services/stock/src/s0.ts"], "services/stock")
        # 60% of the code: too big to be one module even as a package
        self.assertEqual(modules["web/src/pages/p0.tsx"], "web/src/pages")
        without = git_evidence.assign_modules(paths)
        self.assertEqual(without["services/orders/src/routes/r0.ts"], "services/orders/src/routes")

    def test_fixed_depth_overrides_sizing(self):
        modules = git_evidence.assign_modules(["a/b/c/d.py", "a/x.py"], fixed_depth=2)
        self.assertEqual(modules, {"a/b/c/d.py": "a/b", "a/x.py": "a"})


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
        self.assertTrue(git_evidence.is_noise("app/migrations/0002_add.py", []))
        self.assertFalse(git_evidence.is_noise("src/lock.py", []))
        self.assertTrue(git_evidence.is_noise("docs/x.md", ["docs/*"]))


if __name__ == "__main__":
    unittest.main()
