#!/bin/sh
# Self-check for inline-script-hashes.ts: sh infra/web/inline-script-hashes.test.sh
# The fixture's `$_TSR` is TanStack's router state, written literally on purpose.
# shellcheck disable=SC2016
set -eu
dir=$(cd "$(dirname "$0")" && pwd)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

hash() { printf '%s' "$1" | openssl dgst -sha256 -binary | base64; }

# The browser hashes exactly the text between the tags, whitespace included.
printf '%s' '<html><head><script src="/assets/app.js"></script><script async src = "/b.js"></script><SCRIPT type="module">
  boot();
</SCRIPT><script data-src="x">window.$_TSR={}</script></head><body></body></html>' > "$tmp/_shell.html"

got=$(bun "$dir/inline-script-hashes.ts" "$tmp/_shell.html")
want="'sha256-$(hash '
  boot();
')' 'sha256-$(hash 'window.$_TSR={}')'"
[ "$got" = "$want" ] || { echo "FAIL: got $got, want $want"; exit 1; }

# A shell with no inline script fails the build instead of shipping an empty CSP.
printf '%s' '<script src="/a.js"></script>' > "$tmp/none.html"
if bun "$dir/inline-script-hashes.ts" "$tmp/none.html" > /dev/null 2>&1; then
  echo "FAIL: a shell without inline scripts passed"
  exit 1
fi
echo "inline-script-hashes ok"
