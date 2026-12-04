#!/bin/sh
# Self-check for smoke.sh with docker, curl and sleep stubbed: sh infra/deploy/smoke.test.sh
# Its exit status is what rolls a release back, so a service that does not answer, or
# answers with the wrong thing, must fail it.
set -eu
root=$(CDPATH='' cd -- "$(dirname "$0")" && pwd)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
mkdir "$tmp/bin"
# A container's address is its name, so curl's stub sees which service is asked.
cat > "$tmp/bin/docker" <<'SH'
#!/bin/sh
for name; do :; done
case "$name" in *"$GONE"*) exit 1 ;; esac
echo "$name"
SH
cat > "$tmp/bin/curl" <<'SH'
#!/bin/sh
for url; do :; done
echo "$url" >> "$TRACE"
case "$url" in
  *"$BAD"*) echo "$ANSWER"; exit "$CURL_STATUS" ;;
  *-core-1:8080/api/health/live) echo '200 application/json; charset=utf-8' ;;
  *) echo '200 text/html; charset=utf-8' ;;
esac
SH
printf '#!/bin/sh\n' > "$tmp/bin/sleep"
chmod +x "$tmp/bin/"*
export PATH="$tmp/bin:$PATH" TRACE="$tmp/trace" GONE=none BAD=none ANSWER='' CURL_STATUS=0

# Every service of the project named is asked where Pangolin reaches it.
sh "$root/smoke.sh" tagaroa-prod > "$tmp/log"
cat > "$tmp/want" <<'URLS'
http://tagaroa-prod-core-1:8080/api/health/live
http://tagaroa-prod-auth-1:80/
http://tagaroa-prod-admin-1:80/
http://tagaroa-prod-workspace-1:80/
http://tagaroa-prod-engineering-1:80/engineering
URLS
cmp "$tmp/want" "$TRACE"
rm "$TRACE"
sh "$root/smoke.sh" > "$tmp/log"
[ "$(grep -c '^http://tagaroa-dev-' "$TRACE")" = 5 ]

refused() { # what
  if sh "$root/smoke.sh" > "$tmp/log" 2>&1; then echo "Passed with $1" >&2; exit 1; fi
}
for BAD in core-1 auth-1 admin-1 workspace-1 engineering-1; do
  # No answer at all, a server error, a missing page, and a 200 of the wrong type.
  CURL_STATUS=7 ANSWER='000 '
  refused "$BAD unreachable"
  grep -q '^FAIL ' "$tmp/log"
  CURL_STATUS=0
  for ANSWER in '500 text/html' '404 application/json' '200 text/plain'; do refused "$BAD answering $ANSWER"; done
done
# A container that is not there.
BAD=none GONE=admin-1
refused 'no admin container'

# One slow to start is asked again, and passes once it answers.
GONE=none
cat > "$tmp/bin/curl" <<'SH'
#!/bin/sh
echo asked >> "$TRACE"
[ "$(wc -l < "$TRACE")" -gt 3 ] || { echo '000 '; exit 7; }
case "$*" in */api/health/live) echo '200 application/json' ;; *) echo '200 text/html' ;; esac
SH
rm "$TRACE"
sh "$root/smoke.sh" > "$tmp/log"
echo 'PASS: smoke'
