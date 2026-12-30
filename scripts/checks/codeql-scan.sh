#!/usr/bin/env bash
# The heavy test run `security/code scanning` (scripts/test-runs/runs.json): CodeQL over the workflows and the code of
# this repository with its default queries and .github/codeql/codeql-config.yml. Findings are printed as
# `<rule> <file>:<line>` and never fail the run; a scan that does not end is red. It uploads nothing. It needs a test VM
# of 4 cores with 8 GiB.
set -euo pipefail
cd "$(dirname "$0")/../.."

# The bundle holds the program and the queries, pinned by its hash.
VERSION=2.27.7
case "$(uname -m)" in
  aarch64 | arm64)
    FILE=codeql-bundle-linux-arm64.tar.gz
    SHA256=aaee40ab6b257c31016322b850a069936075b45f3819c62efca9863df5e4203f
    ;;
  *)
    FILE=codeql-bundle-linux64.tar.gz
    SHA256=3305b7323394d5a0e31b1804bdb6869ecb79417d14b8a7d1ae66e5fdc347ff60
    ;;
esac

# Below node_modules, which git leaves out, and CodeQL for TypeScript. Its scan of the workflows also reads the
# `action.yml` files of installed packages, so it may print findings of those.
WORK=node_modules/.codeql-scan
trap 'rm -rf "$WORK"' EXIT
rm -rf "$WORK"
mkdir -p "$WORK"

echo "Loads CodeQL ${VERSION}"
curl -fsSL --retry 3 -o "$WORK/$FILE" \
  "https://github.com/github/codeql-action/releases/download/codeql-bundle-v${VERSION}/${FILE}"
echo "${SHA256}  ${WORK}/${FILE}" | sha256sum -c --quiet -
tar -xzf "$WORK/$FILE" -C "$WORK" --no-same-owner
rm -f "${WORK:?}/$FILE"

for language in actions javascript-typescript; do
  echo "CodeQL ${language}"
  "$WORK/codeql/codeql" database create --quiet "$WORK/$language" --language="$language" --build-mode=none \
    --source-root=. --codescanning-config=.github/codeql/codeql-config.yml --ram=4096 --threads=4
  "$WORK/codeql/codeql" database analyze --quiet "$WORK/$language" --format=sarif-latest \
    --output="$WORK/$language.sarif" --ram=4096 --threads=4
  node -e '
    const { runs } = JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8"));
    const results = runs.flatMap((run) => run.results);
    for (const { ruleId, locations } of results) {
      const place = locations?.[0]?.physicalLocation;
      console.log(place ? `${ruleId} ${place.artifactLocation.uri}:${place.region?.startLine ?? 1}` : ruleId);
    }
    console.log(`CodeQL ${process.argv[2]}: ${results.length} findings`);
  ' "$WORK/$language.sarif" "$language"
done
