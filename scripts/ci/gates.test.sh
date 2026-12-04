#!/bin/bash
# Self-test for gates.sh, against a throwaway git repository.
set -euo pipefail
gates="$(cd "$(dirname "$0")" && pwd)/gates.sh"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cd "$tmp"
git init -q
git config user.email test@example.invalid
git config user.name test
# The many commits below start git's background maintenance, which would still be
# writing here while the trap deletes it.
git config maintenance.auto false
commit() { git add -A && git commit -qm "$1" && git rev-parse HEAD; }
# Formatted as oxfmt writes it: range searches for the exact `"version": "X.Y.Z"` line.
version() { mkdir -p servers/core/drizzle && printf '{\n  "name": "@servers/core",\n  "version": "%s"\n}\n' "$1" > servers/core/package.json; }
# A bare [[ ]] does not stop macOS's bash 3.2 under set -e.
check() { "$@" || { echo "Failed: $*"; exit 1; }; }
fails() { if "$@" > out 2>&1; then echo "Expected a failure: $*"; cat out; exit 1; fi; }

version 0.1.0
printf 'PORT=8080\n' > servers/core/.env.example
printf 'CREATE TABLE "a" ("id" text);\n' > servers/core/drizzle/0000_init.sql
v010=$(commit 'core 0.1.0')
printf 'CREATE TABLE "b" ("id" text);\n--> statement-breakpoint\n-- a comment that says drop table\n' > servers/core/drizzle/0001_add.sql
add=$(commit 'additive')
version 0.2.0
v020=$(commit 'core 0.2.0')

# range: nothing for a first release or an unchanged core; else the commit of prod's version.
check test -z "$(bash "$gates" range HEAD '')"
check test -z "$(bash "$gates" range HEAD 0.2.0)"
check test "$(bash "$gates" range HEAD 0.1.0)" = "$v010"
fails bash "$gates" range HEAD 0.0.9
echo 'PASS: range'

bash "$gates" migrations "$v010" "$add" > out
grep -q '0001_add.sql: adds only' out
printf 'DELETE FROM "a";\n' > servers/core/drizzle/0002_dedup.sql
destructive=$(commit 'destructive')
fails bash "$gates" migrations "$v020" "$destructive"
grep -q '0002_dedup.sql changes or removes existing schema' out
git reset -q --hard "$v020"
for statement in 'DROP TRIGGER revoke_access ON "a";' 'DROP FUNCTION revoke();' 'CREATE OR REPLACE FUNCTION revoke() RETURNS trigger AS $$ BEGIN RETURN NULL; END $$ LANGUAGE plpgsql;' \
  $'DROP\nTRIGGER revoke_access ON "a";' 'CREATE  OR REPLACE VIEW v AS SELECT 1;' $'DELETE\nFROM "a";' \
  'ALTER TABLE "a" DISABLE TRIGGER revoke_access;' 'ALTER FUNCTION revoke() SECURITY INVOKER;' 'REVOKE SELECT ON "a" FROM app;' \
  'ALTER TABLE "a" SET SCHEMA "s";' 'ALTER TABLE "a" ALTER "id" SET DEFAULT 1;' \
  'ALTER TABLE "a" DISABLE ROW LEVEL SECURITY;' 'ALTER TABLE "a" NO FORCE ROW LEVEL SECURITY;' 'ALTER POLICY p ON "a" USING (true);' \
  'UPDATE "a" SET "id" = NULL;' 'UPDATE "a" SET("id") = ROW(NULL);' $'UPDATE\nONLY "s"."a" AS t\nSET "id" = NULL;' 'WITH gone AS (SELECT 1) UPDATE "a" x SET "id" = NULL;' \
  $'CREATE TABLE "c" ("id" text);\n--> statement-breakpoint\nUPDATE "a" SET "id" = NULL;' \
  $'INSERT INTO "a" VALUES (1) ON CONFLICT ("id") DO UPDATE\nSET "id" = excluded."id";' \
  'MERGE INTO "a" USING "b" ON "a"."id" = "b"."id" WHEN MATCHED THEN UPDATE SET "id" = NULL;' \
  $'MERGE INTO "a" USING "b" ON "a"."id" = "b"."id"\nWHEN MATCHED AND "b"."id" IS NULL THEN\nDELETE;' \
  'WITH gone AS (MERGE INTO "a" USING "b" ON "a"."id" = "b"."id" WHEN NOT MATCHED BY SOURCE THEN DELETE) SELECT 1;' \
  'MERGE INTO "a" USING "b" ON "a"."id" = "b"."id" WHEN MATCHED THEN DELETE WHEN NOT MATCHED THEN INSERT VALUES (1);'; do
  printf '%s\n' "$statement" > servers/core/drizzle/0002_weaken.sql
  fails bash "$gates" migrations "$v020" "$(commit "$statement")"
  grep -q '0002_weaken.sql changes or removes existing schema' out
  git reset -q --hard "$v020"
done
# The word in a foreign key or a trigger rewrites no existing row.
printf 'CREATE TABLE "c" ("id" text REFERENCES "a" ("id") ON UPDATE SET NULL ON DELETE SET NULL);\nCREATE TRIGGER t BEFORE UPDATE OF "id" ON "c" FOR EACH ROW EXECUTE FUNCTION f();\n' > servers/core/drizzle/0002_word.sql
bash "$gates" migrations "$v020" "$(commit 'update as a word')" > out
grep -q '0002_word.sql: adds only' out
git reset -q --hard "$v020"
# Nor does a column or a MERGE's insert that only reads like one.
printf 'CREATE TABLE "c" ("deleted_at" timestamp, CHECK (CASE WHEN true THEN deleted_at IS NULL END));\nMERGE INTO "c" USING "a" ON false WHEN NOT MATCHED THEN INSERT DEFAULT VALUES;\n' > servers/core/drizzle/0002_merge.sql
bash "$gates" migrations "$v020" "$(commit 'merge that inserts')" > out
grep -q '0002_merge.sql: adds only' out
git reset -q --hard "$v020"
# A DROP followed by more SQL than a pipe holds: `grep -q` stopping early must
# not read as "adds only".
{ printf 'DROP TABLE "a";\n'; for i in $(seq 1 5000); do printf 'CREATE INDEX "i%s" ON "b" ("id");\n' "$i"; done; } > servers/core/drizzle/0002_big.sql
fails bash "$gates" migrations "$v020" "$(commit 'large destructive')"
grep -q '0002_big.sql changes or removes existing schema' out
git reset -q --hard "$v020"
printf -- '-- migration-guard: allow  \nDELETE FROM "a";\n' > servers/core/drizzle/0002_dedup.sql
fails bash "$gates" migrations "$v020" "$(commit 'empty reason')"
git reset -q --hard "$v020"
printf -- '-- migration-guard: allow duplicates were never valid\nDELETE FROM "a";\n' > servers/core/drizzle/0002_dedup.sql
bash "$gates" migrations "$v020" "$(commit 'allowed')" > out
grep -q 'allowed: duplicates were never valid' out
git reset -q --hard "$v020"
printf -- '-- migration-guard: allow just in case\nCREATE TABLE "c" ("id" text);\n' > servers/core/drizzle/0002_more.sql
fails bash "$gates" migrations "$v020" "$(commit 'needless allow')"
grep -q 'its migration-guard allow is not needed' out
git reset -q --hard "$v020"
printf 'CREATE TABLE "a" ("id" text, "x" text);\n' > servers/core/drizzle/0000_init.sql
fails bash "$gates" migrations "$v010" "$(commit 'edited')"
grep -q '0000_init.sql: an applied migration was changed or removed' out
# A comparison git cannot make must not read as "nothing changed".
fails bash "$gates" migrations no-such-commit HEAD
fails bash "$gates" migrations "$v010" no-such-commit
echo 'PASS: migrations'

git reset -q --hard "$v020"
printf 'PORT=8080\nNEW_KEY=x\n# OPTIONAL_KEY=\n' > servers/core/.env.example
keys=$(commit 'new key')
printf 'PORT\n' > prod-keys
fails bash "$gates" config "$v020" "$keys" prod-keys
grep -q 'NEW_KEY is new' out
if grep -q OPTIONAL_KEY out; then echo 'A commented key was required'; exit 1; fi
printf 'PORT\nNEW_KEY\n' > prod-keys
bash "$gates" config "$v020" "$keys" prod-keys > out
grep -q 'NEW_KEY: on prod' out
fails bash "$gates" config no-such-commit "$keys" prod-keys
# A key that was there before needs nothing on prod when only its example value or
# its place in the file changes; one that was only a comment is new.
printf 'NEW_KEY=y\nPORT=9090\nOPTIONAL_KEY=z\n' > servers/core/.env.example
changed=$(commit 'changed values')
printf 'OPTIONAL_KEY\n' > prod-keys
check bash "$gates" config "$keys" "$changed" prod-keys
: > prod-keys
fails bash "$gates" config "$keys" "$changed" prod-keys
check test "$(grep -c '^::error::' out)" = 1
grep -q 'OPTIONAL_KEY is new' out
# No new key, and no migration, is a pass.
check bash "$gates" config "$keys" "$keys" prod-keys
check bash "$gates" migrations "$keys" "$keys"
echo 'PASS: config'
