#!/usr/bin/env bash
# Puts the proposal and its context in the run's workspace.
set -eu
cp -a "$(cd "$(dirname "$0")" && pwd)/files/." .
