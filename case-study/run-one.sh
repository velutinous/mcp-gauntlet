#!/usr/bin/env bash
# Runs mcp-gauntlet against one server and writes case-study/out/<id>.{json,surface.json,meta.json,log}.
# Expects ID, SERVER (the servers.json entry as JSON) and COMMAND in the environment,
# and a built mcp-gauntlet in dist/. Never fails the job on findings: the exit codes are recorded instead.
set -uo pipefail
out="case-study/out"
mkdir -p "$out" /tmp/case-study-fs
read -r -a cmd <<< "$COMMAND"

node dist/cli.js inspect --json --timeout 120000 -- "${cmd[@]}" > "$out/$ID.surface.json" 2> "$out/$ID.inspect.log"
inspect_exit=$?
node dist/cli.js check --name "$ID" --format json --fail-on error --timeout 120000 -- "${cmd[@]}" > "$out/$ID.json" 2> "$out/$ID.check.log"
check_exit=$?

jq -n \
  --argjson server "$SERVER" \
  --arg date "$(date -u +%FT%TZ)" \
  --arg gauntlet "$(node -p 'require("./package.json").version')" \
  --arg commit "${GITHUB_SHA:-local}" \
  --arg run "${GITHUB_RUN_ID:+$GITHUB_SERVER_URL/$GITHUB_REPOSITORY/actions/runs/$GITHUB_RUN_ID}" \
  --argjson inspect_exit "$inspect_exit" \
  --argjson check_exit "$check_exit" \
  '{server: $server, date: $date, mcp_gauntlet: {version: $gauntlet, commit: $commit}, run: (if $run == "" then null else $run end), inspect_exit: $inspect_exit, check_exit: $check_exit}' \
  > "$out/$ID.meta.json"

echo "$ID: inspect exit $inspect_exit, check exit $check_exit (0 clean, 1 findings at or above --fail-on, 2 could not connect)"
cat "$out/$ID.check.log" >&2

# Also print the results to the job log, so they can be read without downloading the artifact.
for f in "$ID.json" "$ID.meta.json" "$ID.surface.json"; do
  echo "::group::$f"
  echo "BEGIN $f"
  cat "$out/$f"
  echo
  echo "END $f"
  echo "::endgroup::"
done
