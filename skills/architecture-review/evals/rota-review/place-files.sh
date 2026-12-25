#!/usr/bin/env bash
# Builds the rota fixture, with its planned git history, in the run's
# workspace (the current directory, which starts empty).
set -eu
fixtures="$(cd "$(dirname "$0")/../../../../evals/fixtures" && pwd)"
python3 "$fixtures/build_history.py" "$fixtures/rota" . >/dev/null
