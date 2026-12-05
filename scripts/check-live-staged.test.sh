#!/bin/sh
# Self-test for check-live-staged.sh, in a throwaway repository.
#   sh scripts/check-live-staged.test.sh
set -eu
script=$(cd "$(dirname "$0")" && pwd)/check-live-staged.sh
# Run from a git hook, these would point git at the real repository.
unset GIT_DIR GIT_INDEX_FILE GIT_WORK_TREE
tmp=$(mktemp -d "${TMPDIR:-/tmp}/live-staged.XXXXXX")
trap 'rm -rf "$tmp"' EXIT
cd "$tmp"
git init -q .
git config user.email t@t
git config user.name t
git config commit.gpgsign false
inject="import ImpeccableLiveRoot from '../components/ImpeccableLiveRoot';"
root=apps/a/src/routes/__root.tsx
mkdir -p apps/a/src/routes apps/b/src/routes
i=0
while [ "$i" -lt 40 ]; do echo "const line$i = $i;"; i=$((i + 1)); done > "$root"
git add -A
git commit -qm base
passes() { sh "$script" 2>/dev/null || { echo "FAIL: refused $1"; exit 1; }; }
refuses() { if sh "$script" 2>/dev/null; then echo "FAIL: let through $1"; exit 1; fi; }

passes "an empty index"
echo "// edit" >> "$root"
git add -A
passes "a clean edit"
echo "$inject" >> "$root"
passes "an injection that is not staged"
git add -A
refuses "a staged injection"
git reset -q --hard

git mv "$root" apps/b/src/routes/__root.tsx
git add -A
passes "a clean move"
echo "$inject" >> apps/b/src/routes/__root.tsx
git add -A
refuses "an injection in a moved route"
git reset -q --hard

mkdir -p apps/a/src/other
echo "$inject" > apps/a/src/other/notes.ts
git add -A
passes "the symbol in a file Live never writes"
git reset -q --hard

# A git that cannot list the index must not read as nothing staged.
GIT_DIR="$tmp/missing" refuses "a staged list git could not read"
echo "check-live-staged: ok"
