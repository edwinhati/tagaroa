#!/bin/bash
# qa-scope.sh against a scratch repository and a stubbed turbo.
set -euo pipefail
root=$(cd "$(dirname "$0")/../.." && pwd)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cd "$tmp"
git init -q
git config user.email test@example.com
git config user.name test
git config commit.gpgsign false
mkdir -p node_modules/.bin
echo node_modules/ > .gitignore
git add .gitignore
git commit -qm base
base=$(git rev-parse HEAD)

# Prints $AFFECTED (one package per line) as `turbo ls --affected` JSON, after a
# line of chatter like the real one; $TURBO_FAILS makes it exit non-zero.
cat > node_modules/.bin/turbo <<'SH'
#!/bin/sh
[ -z "${TURBO_FAILS:-}" ] || exit 1
echo '• turbo 2.0.0'
printf '%s\n' $AFFECTED | jq -R . | jq -sc '{packages: {items: map({name: .})}}'
SH
chmod +x node_modules/.bin/turbo

# scope EXPECTED [BASE]: what qa-scope prints, against the commit on top of the base.
scope() {
  local expected=$1 got
  shift
  got=$(bash "$root/scripts/ci/qa-scope.sh" "$@" 2>/dev/null | tr '\n' ' ')
  [[ $got == "$expected " ]] || { echo "Expected '$expected', got '$got'" >&2; exit 1; }
}
# change FILE...: one commit on the base touching these files.
change() {
  git reset -q --hard "$base"
  local file
  for file in "$@"; do mkdir -p "$(dirname "$file")"; echo x > "$file"; done
  git add -A
  git commit -qm change
}
all="integration=true e2e_auth=true e2e_admin=true"
none="integration=false e2e_auth=false e2e_admin=false"
export AFFECTED=""

# No base, or one the checkout lacks: everything.
change servers/core/src/a.ts
scope "$all"
scope "$all" 0000000000000000000000000000000000000000

# Only files no suite reads.
change README.md docs/x.md .changeset/y.md infra/deploy/deploy.sh scripts/ci/gates.sh
scope "$none" "$base"

# Outside the workspaces and not provably ignored: everything.
change docs/x.md infra/docker/docker-compose.yml
scope "$all" "$base"
change package.json
scope "$all" "$base"
change scripts/ci/qa-scope.sh
scope "$all" "$base"

# A workspace change runs the suites whose servers turbo marks affected.
change apps/admin/src/a.ts docs/x.md
AFFECTED="@apps/admin" scope "integration=false e2e_auth=false e2e_admin=true" "$base"
AFFECTED="@apps/auth" scope "integration=false e2e_auth=true e2e_admin=true" "$base"
AFFECTED="@domains/engineering" scope "integration=false e2e_auth=true e2e_admin=false" "$base"
AFFECTED="@repo/ui @servers/core" scope "$all" "$base"
AFFECTED="@repo/email" scope "$none" "$base"

# A file moved out of a workspace still counts where it was.
change packages/shell/src/moved.ts
moved_from=$(git rev-parse HEAD)
mkdir -p docs
git mv packages/shell/src/moved.ts docs/moved.ts
git commit -qm move
AFFECTED="@servers/core" scope "$all" "$moved_from"
change apps/admin/src/a.ts docs/x.md

# Turbo failing, or naming nothing for a workspace change: everything.
TURBO_FAILS=1 AFFECTED="@apps/admin" scope "$all" "$base"
AFFECTED="" scope "$all" "$base"

# Inside Actions the same lines are appended to $GITHUB_OUTPUT.
export GITHUB_OUTPUT="$tmp/output"
echo earlier=1 > "$GITHUB_OUTPUT"
AFFECTED="@apps/admin" bash "$root/scripts/ci/qa-scope.sh" "$base" >/dev/null 2>&1
[[ $(cat "$GITHUB_OUTPUT") == $'earlier=1\nintegration=false\ne2e_auth=false\ne2e_admin=true' ]]

echo "qa-scope.sh: all cases passed"
