#!/bin/bash
# Runs check-changesets.sh against one-commit changes in a scratch worktree.
set -euo pipefail
root=$(cd "$(dirname "$0")/../.." && pwd)
command -v "$root/node_modules/.bin/turbo" >/dev/null || { echo "check-changesets test: run bun install first" >&2; exit 1; }
tmp=$(mktemp -d)
out=$(mktemp)
git -C "$root" worktree add -q --detach "$tmp" HEAD
trap 'git -C "$root" worktree remove --force "$tmp"; rm -f "$out"' EXIT
cd "$tmp"
export PATH="$root/node_modules/.bin:$PATH"

# Commits the working tree, runs the check against its parent, then undoes it.
expect() { # pass|fail description
  git add -A
  git -c user.name=t -c user.email=t@t.invalid commit -q --no-verify -m probe
  if bash "$root/scripts/ci/check-changesets.sh" HEAD^1 > "$out" 2>&1; then got=pass; else got=fail; fi
  git reset -q --hard HEAD^1
  [[ $got == "$1" ]] || { echo "FAIL: $2: expected $1, got $got"; cat "$out"; exit 1; }
  # A failure must be the check's verdict, not a crash.
  [[ $got == pass ]] || grep -q '^::error::' "$out" || { echo "FAIL: $2: no verdict"; cat "$out"; exit 1; }
}
changeset() { printf -- '---\n%s\n---\n\nProbe.\n' "$1" > .changeset/zz-probe.md; }

echo '// probe' >> apps/auth/src/lib/forms.ts
expect fail "an app source change without a changeset"
echo '// probe' >> apps/auth/src/lib/forms.ts
changeset '"@apps/auth": patch'
expect pass "an app source change with its changeset"
# A turbo that cannot say what the change reaches must not read as "nothing".
stub=$(mktemp -d)
printf '#!/bin/bash\n[[ "$*" == *--filter=* ]] && exit 1\nexec "%s" "$@"\n' "$root/node_modules/.bin/turbo" > "$stub/turbo"
chmod +x "$stub/turbo"
echo '// probe' >> apps/auth/src/lib/forms.ts
git -c user.name=t -c user.email=t@t.invalid commit -qam probe --no-verify
if PATH="$stub:$PATH" bash "$root/scripts/ci/check-changesets.sh" HEAD^1 > "$out" 2>&1; then
  echo "FAIL: a turbo failure passed the check"; cat "$out"; exit 1
fi
# Nor may a git that cannot list the changed files.
rm "$stub/turbo"
printf '#!/bin/bash\n[[ "$*" == "diff --no-renames "* ]] && exit 1\nexec "%s" "$@"\n' "$(command -v git)" > "$stub/git"
chmod +x "$stub/git"
if PATH="$stub:$PATH" bash "$root/scripts/ci/check-changesets.sh" HEAD^1 > "$out" 2>&1; then
  echo "FAIL: a git failure passed the check"; cat "$out"; exit 1
fi
git reset -q --hard HEAD^1
rm -rf "$stub"
echo '// probe' >> apps/auth/src/lib/forms.ts
changeset "'@apps/auth': patch"
expect pass "a changeset that single-quotes the name, as YAML allows"
echo '// probe' >> packages/contracts/src/directory.ts
changeset '"@apps/auth": patch'
expect fail "a shared package change that names only one of its apps"
git mv packages/shell/src/urls.ts packages/shell/src/urls.md
expect fail "a source file renamed to one that does not count"
echo '// probe' >> apps/auth/src/lib/forms.test.ts
echo probe >> apps/auth/README.md
echo '// probe' >> apps/auth/playwright.deployed.config.ts
echo '// probe' >> servers/core/test/database.ts
expect pass "tests, test folders, Playwright configs and Markdown only"
echo '# probe' >> infra/web/Caddyfile
changeset '"@apps/auth": patch'
expect fail "a web image change that misses three apps"
echo '// probe' >> packages/shell/src/urls.ts
changeset $'"@apps/auth": patch\n"@apps/admin": patch\n"@apps/workspace": patch\n"@domains/engineering": patch\n"@repo/shell": patch'
expect fail "a changeset that names a shared package"
changeset '"@apps/auth": patch'
printf -- '---\n"@apps/admin": patch\n---\n\nProbe.\n' > .changeset/zz-probe-2.md
git add -A
git -c user.name=t -c user.email=t@t.invalid commit -q --no-verify -m pending
# shellcheck disable=SC2046 # one path per changeset
git rm -q $(git ls-files '.changeset/*.md' | grep -vE '^\.changeset/(README|zz-probe-2)\.md$')
echo '// probe' >> apps/auth/src/lib/forms.ts
expect fail "a release PR that leaves a changeset pending"
# shellcheck disable=SC2046
git rm -q $(git ls-files '.changeset/*.md' | grep -v '^\.changeset/README\.md$')
echo '// probe' >> apps/auth/src/lib/forms.ts
expect pass "a release PR"
echo 'PASS: changesets must name every app or core a change reaches'
