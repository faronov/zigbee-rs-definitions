#!/bin/sh
# Every package in package-lock.json must resolve to the public npm registry:
# CI and releases install from it, and a lockfile written behind a private
# mirror (a user-level npm registry setting) does not install elsewhere.
set -eu
lock="${1:-package-lock.json}"
bad="$(grep -n '"resolved": "' "$lock" | grep -v '"resolved": "https://registry.npmjs.org/' || true)"
if [ -n "$bad" ]; then
  echo "$bad" | head -20
  echo "::error file=$lock::$(echo "$bad" | wc -l | tr -d ' ') resolved URLs outside https://registry.npmjs.org/; regenerate the lockfile against the public registry (the repository .npmrc sets it)"
  exit 1
fi
echo "$lock: $(grep -c '"resolved": "' "$lock") packages, all from https://registry.npmjs.org/"
