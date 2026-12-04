#!/bin/bash
# The checks a person used to make before approving a release, as code. Production's
# Test step runs both; pull requests run `migrations` (development.yml), so a
# migration that needs an allow gets it before dev applies it and the file is frozen.
#
#   bash scripts/ci/gates.sh migrations <from> <to>
#   bash scripts/ci/gates.sh config <from> <to> <file of prod's .env key names>
#   bash scripts/ci/gates.sh range <to> <prod's core version>   (prints <from>, or nothing)
#
# migrations: every migration added in from..to only adds (tables, columns, indexes).
#   Rollback restores images, never the schema, so anything else must be marked in
#   its file with `-- migration-guard: allow <reason>`. An allow on an additive
#   migration fails too, so none is left behind by mistake. Changing or removing an
#   applied migration always fails (scripts/ci/check-migrations.sh blocks it on PRs).
# config: every key added uncommented to servers/core/.env.example in from..to is in
#   prod's .env. Keys that were there before already work on prod.
# range: core ships migrations and needs config only with a new version, so <from>
#   is the commit that set prod's core version, the tree its image was built from.
#   Nothing is printed when core keeps its version, or for the first release
#   (no prod version): its database is empty and its .env set up by hand.
set -euo pipefail
# Any DROP (a trigger or function as much as a table); CREATE OR REPLACE, which
# overwrites a definition the previous image ran against; a changed column (PostgreSQL
# takes ALTER with or without COLUMN); a move to another schema; and what switches a
# safeguard off without dropping it: a disabled trigger, an altered function or
# policy, a revoked grant, row level security turned off; and an UPDATE, an upsert's
# and a MERGE's too, whose old values are gone (a trigger's or foreign key's has no
# table before SET), and a MERGE's DELETE, which names no table. Matched per statement, with whitespace squeezed, so a line break
# or a double space hides nothing.
non_additive='(^|[^a-z0-9_])drop |create or replace|rename|alter column|alter table .* alter |set schema|truncate|delete from|set not null|alter table .* type |disable trigger|alter function|(^|[^a-z0-9_])revoke |disable row level|no force row level|alter policy|(^|[^a-z0-9_])update (only )?[^ ]+ (as )?([^ ]+ )?set[ (]|(do|then) update set[ (]|then delete([^a-z0-9_]|$)'

case ${1:-} in
  range)
    to=${2:?} prod=${3-}
    now=$(git show "$to:servers/core/package.json" | jq -r .version)
    [[ -n $prod && $prod != "$now" ]] || exit 0
    from=$(git log --format=%H -S"\"version\": \"$prod\"" "$to" -- servers/core/package.json | tail -1)
    [[ -n $from ]] || { echo "No commit on $to sets core $prod, so what prod runs is unknown." >&2; exit 1; }
    echo "$from"
    ;;
  migrations)
    from=${2:?} to=${3:?} failed=0
    # Not a process substitution: its failure is lost, and reads as "no changes".
    changes=$(git diff --name-status --no-renames "$from" "$to" -- servers/core/drizzle/)
    while IFS=$'\t' read -r status file; do
      [[ $file == *.sql ]] || continue
      name=${file##*/}
      if [[ $status != A ]]; then
        echo "::error::$name: an applied migration was changed or removed."; failed=1; continue
      fi
      sql=$(git show "$to:$file")
      allow=$(grep -m1 -E '^-- migration-guard: allow ' <<< "$sql" || true)
      reason=$(sed -E 's/^-- migration-guard: allow +//' <<< "$allow")
      # Not a pipe: under pipefail, `grep -q` exiting at the first match kills a
      # writer still holding more than a pipe's worth, and the match reads as none.
      code=$(grep -v '^[[:space:]]*--' <<< "$sql" | tr -s '[:space:]' ' ' | tr ';' '\n' || true)
      if grep -qiE "$non_additive" <<< "$code"; then
        if [[ -n ${reason// /} ]]; then echo "$name: not additive, allowed: $reason"
        else echo "::error::$name changes or removes existing schema, which a rollback cannot undo. If that is safe, say why in the file: -- migration-guard: allow <reason>"; failed=1; fi
      elif [[ -n $allow ]]; then
        echo "::error::$name only adds, so its migration-guard allow is not needed. Remove it."; failed=1
      else
        echo "$name: adds only"
      fi
    done <<< "$changes"
    exit "$failed"
    ;;
  config)
    from=${2:?} to=${3:?} keys=${4:?} failed=0
    diff=$(git diff -U0 "$from" "$to" -- servers/core/.env.example)
    added=$(sed -nE 's/^\+([A-Z][A-Z0-9_]*)=.*/\1/p' <<< "$diff" | sort -u)
    # A line that moved or got another example value is in the diff both ways.
    before=$(sed -nE 's/^-([A-Z][A-Z0-9_]*)=.*/\1/p' <<< "$diff")
    while read -r key; do
      [[ -n $key ]] || continue
      if grep -qxF "$key" <<< "$before"; then continue; fi
      if grep -qxF "$key" "$keys"; then echo "$key: on prod"
      else echo "::error::$key is new in servers/core/.env.example and missing from prod's .env. Add it in Infisical (project Tagaroa, env prod); the VM's agent writes it into .env within 5 minutes. Then re-run."; failed=1; fi
    done <<< "$added"
    exit "$failed"
    ;;
  *) echo 'usage: gates.sh migrations|config|range …' >&2; exit 2 ;;
esac
