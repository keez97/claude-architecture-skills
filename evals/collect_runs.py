#!/usr/bin/env python3
"""Turn `claude plugin eval --json --keep-temp` results into a review workspace.

`claude plugin eval` compares a plugin against no plugin. Comparing three
configurations (the new skill, the original skills, no skill) takes more than
one invocation, and its result file holds scores but not what each run wrote.
This script gathers the runs of several invocations into one folder per case
and configuration, holding the review each run produced, the principles file
if it wrote one, the grader verdicts and the cost:

    <out>/<case>/eval_metadata.json
    <out>/<case>/<configuration>/outputs/review.md
    <out>/<case>/<configuration>/outputs/principles.md
    <out>/<case>/<configuration>/grading.json
    <out>/<case>/<configuration>/timing.json

Usage:
    collect_runs.py OUT_DIR NAME=RESULT.json:ARM [NAME=RESULT.json:ARM ...]

NAME is the configuration's folder name (with_skill, old_skill, without_skill),
RESULT.json the file written by --json, and ARM is `with` or `without`: which
arm of that invocation to take. The runs must have been made with --keep-temp,
because the review text and the files a run wrote live only in its kept folder.
"""

import json
import sys
from collections import Counter
from pathlib import Path

PRINCIPLES = "docs/architecture/principles.md"


def read_trace(trace_path):
    """Return (final reply, tool-call counts, tokens processed) from a run's trace.

    Tokens are summed over every model call in the run, subagents included,
    counting each call once (the trace repeats a call's usage for each block
    of its reply).
    """
    reply, tools, tokens, seen = "", Counter(), 0, set()
    path = Path(trace_path)
    if not path.exists():
        return reply, tools, None
    for line in path.read_text().splitlines():
        try:
            event = json.loads(line)
        except json.JSONDecodeError:
            continue
        kind = event.get("type")
        if kind == "assistant":
            message = event.get("message", {})
            if message.get("id") not in seen:
                seen.add(message.get("id"))
                usage = message.get("usage") or {}
                tokens += sum(usage.get(k) or 0 for k in (
                    "input_tokens", "output_tokens",
                    "cache_creation_input_tokens", "cache_read_input_tokens",
                ))
            content = message.get("content", [])
            for c in content:
                if c.get("type") == "tool_use":
                    tools[c.get("name", "?")] += 1
            if not event.get("parent_tool_use_id"):
                text = "\n\n".join(c["text"] for c in content if c.get("type") == "text")
                if text.strip():
                    reply = text
        elif kind == "result" and not event.get("parent_tool_use_id"):
            if isinstance(event.get("result"), str) and event["result"].strip():
                reply = event["result"]
    return reply, tools, tokens or None


def collect(out_dir, name, result_path, arm):
    result = json.loads(Path(result_path).read_text())
    for case in result["cases"]:
        runs = case["arms"].get(arm) or []
        case_dir = out_dir / case["name"]
        case_dir.mkdir(parents=True, exist_ok=True)
        scored = [g["config"].get("criteria", g["name"]) for g in case["graders"]
                  if g.get("type") == "llm"]
        metadata = case_dir / "eval_metadata.json"
        if not metadata.exists():
            metadata.write_text(json.dumps({
                "eval_name": case["name"],
                "prompt": case["promptMarkdown"],
                "assertions": scored,
            }, indent=2) + "\n")
        criteria = {g["name"]: g["config"].get("criteria", g["name"]) for g in case["graders"]}
        kinds = {g["name"]: g.get("type", "llm") for g in case["graders"]}

        for number, run in enumerate(runs, 1):
            run_dir = case_dir / name
            if len(runs) > 1:
                run_dir = run_dir / f"run-{number}"
            outputs = run_dir / "outputs"
            outputs.mkdir(parents=True, exist_ok=True)

            reply, tools, tokens = read_trace(run.get("tracePath") or "")
            if run.get("error"):
                reply = f"RUN ERROR: {run['error']}\n\n{reply}"
            (outputs / "review.md").write_text(reply or "(no reply captured)\n")

            workspace = Path(run.get("tracePath") or "").parent.parent / "home" / "cwd"
            principles = workspace / PRINCIPLES
            if principles.is_file():
                (outputs / "principles.md").write_text(principles.read_text())

            expectations = [{
                "text": criteria.get(g["name"], g["name"]),
                "name": g["name"],
                "passed": bool(g["passed"]),
                "evidence": g.get("explanation", ""),
                "weight": g.get("weight", 1),
                "scored": g.get("scored", True) and kinds.get(g["name"], "llm") == "llm",
            } for g in run["graders"]]
            # Checks that only the skill is expected to meet (such as writing
            # the principles file) are listed but left out of the pass rate,
            # so configurations are compared on the same checks.
            counted = [e for e in expectations if e["scored"]]
            passed = sum(e["passed"] for e in counted)
            (run_dir / "grading.json").write_text(json.dumps({
                "expectations": expectations,
                "summary": {
                    "passed": passed,
                    "failed": len(counted) - passed,
                    "total": len(counted),
                    "pass_rate": round(passed / len(counted), 4) if counted else 0.0,
                },
                "weighted_score": run.get("score"),
                "execution_metrics": {
                    "tool_calls": dict(tools),
                    "total_tool_calls": sum(tools.values()),
                    "output_chars": len(reply),
                },
                "timing": {"total_duration_seconds": run.get("durationSeconds")},
            }, indent=2) + "\n")
            (run_dir / "timing.json").write_text(json.dumps({
                "total_tokens": tokens,
                "duration_ms": int((run.get("durationSeconds") or 0) * 1000),
                "total_duration_seconds": run.get("durationSeconds"),
                "turns": run.get("turns"),
                "cost_usd": run.get("costUsd"),
            }, indent=2) + "\n")
            print(f"{case['name']}/{name}: score {run.get('score')}, "
                  f"{passed}/{len(counted)} checks, {len(reply)} chars, "
                  f"principles file {'yes' if principles.is_file() else 'no'}")


def main(argv):
    if len(argv) < 3:
        sys.exit(__doc__)
    out_dir = Path(argv[1])
    for spec in argv[2:]:
        name, _, rest = spec.partition("=")
        result_path, _, arm = rest.rpartition(":")
        if not name or not result_path or arm not in ("with", "without"):
            sys.exit(f"Bad argument {spec!r}; expected NAME=RESULT.json:with|without")
        collect(out_dir, name, result_path, arm)


if __name__ == "__main__":
    main(sys.argv)
