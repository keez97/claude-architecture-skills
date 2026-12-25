#!/usr/bin/env bash
# Puts Mealie at a pinned commit, with about 18 months of history, in the
# run's workspace (the current directory, which starts empty).
#
# Fetching that much history can take longer than a scaffold script is
# allowed, so a local clone at /var/tmp/arch-eval-cache/mealie is used when it
# has the commit. To prepare one:
#   git clone --shallow-since=2025-06-01 https://github.com/mealie-recipes/mealie \
#     /var/tmp/arch-eval-cache/mealie
set -eu
sha=c01785b3ea39ad88b15f7e2c3987770de34a6964
cache=/var/tmp/arch-eval-cache/mealie
if git -C "$cache" cat-file -e "$sha^{commit}" 2>/dev/null; then
  cp -a "$cache/." .
else
  git init -q .
  git remote add origin https://github.com/mealie-recipes/mealie
  GIT_LFS_SKIP_SMUDGE=1 git fetch -q --shallow-since=2025-06-01 origin "$sha"
fi
git checkout -q --detach "$sha"
