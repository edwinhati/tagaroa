#!/bin/bash
# Self-test for build.sh's check for a leaked token, with git and docker stubbed.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
mkdir "$tmp/bin"
# A bare [[ ]] does not stop macOS's bash 3.2 under set -e.
check() { "$@" || { echo "Failed: $*"; cat "$tmp/out"; exit 1; }; }
cat > "$tmp/bin/git" <<'SH'
#!/bin/sh
case "$1" in
  init)
    mkdir -p "$3/images/layered"
    echo '  chmod -R g=u /home/frappe/frappe-bench' > "$3/images/layered/Containerfile" ;;
esac
SH
cat > "$tmp/bin/docker" <<'SH'
#!/bin/sh
echo "docker $*" >> "$TRACE"
case "$1" in
  run) cat > "$SCANNED"; exit "$SCAN" ;;
  image) exit "${FAIL_REMOVE:-0}" ;;
esac
SH
chmod +x "$tmp/bin/"*
export PATH="$tmp/bin:$PATH" TRACE="$tmp/trace" SCANNED="$tmp/scanned"
export GIT_USER=fixture GIT_TOKEN=fixture-token

build() { # build <grep's exit status>; sets status
  : > "$TRACE"
  status=0
  SCAN=$1 sh "$here/build.sh" 1.0 > "$tmp/out" 2>&1 || status=$?
}

# grep's 1: every file was read and none holds the token.
build 1
check [ "$status" = 0 ]
check grep -qxF 'Built tagaroa-frappe:1.0' "$tmp/out"
check [ "$(cat "$SCANNED")" = fixture-token ]
# The token goes in on stdin, never in a process's arguments.
check [ "$(grep -c 'fixture-token' "$TRACE")" = 0 ]
check [ "$(grep -c 'image rm' "$TRACE")" = 0 ]

# Found; a file grep could not read; docker unable to run the check at all.
for scan in 0 2 125; do
  build "$scan"
  check [ "$status" = 1 ]
  check grep -qxF 'docker image rm tagaroa-frappe:1.0' "$TRACE"
  check [ "$(grep -c '^Built' "$tmp/out")" = 0 ]
  check grep -q '; removed tagaroa-frappe:1.0' "$tmp/out"
done
check grep -q 'Could not check the whole image for the token (status 125)' "$tmp/out"
build 0
check grep -q 'Revoke the token' "$tmp/out"

# An image that cannot be removed still fails, and is never reported as removed.
for scan in 0 2; do
  FAIL_REMOVE=1 build "$scan"
  check [ "$status" = 1 ]
  check grep -q 'could not remove tagaroa-frappe:1.0' "$tmp/out"
  check [ "$(grep -c '; removed' "$tmp/out")" = 0 ]
done
echo "PASS: build"
