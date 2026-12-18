#!/usr/bin/env bash
# Writes the SBOM of release.yml's bundle, as SPDX, to the file $1: what
# went into the zip besides the code, the Go that built the exe, go-winres,
# which put the exe's icon and manifest in, of tools/go.mod's version, the
# MSFS SDK installer that SimConnect.dll comes from, at the Makefile's
# SDK_URL, and the GeoNames download of places.bin.gz, with their SHA-256
# where there is one to pin. TAG is the release's, REPO the repository,
# owner/name, and GEONAMES_SHA256 the SHA-256 of the GeoNames download.
# Run in the checkout. The document's namespace is the run's, as SPDX
# wants one per document and without a #: a re-run, of another day's
# GeoNames data, makes another.
set -eo pipefail

var() { sed -n "s/^$1 = //p" Makefile; }
go=$(sed -n 's/^toolchain //p' go.mod)
winres=$(sed -n 's|^[[:space:]]*github.com/tc-hib/go-winres \(v[^ ]*\).*|\1|p' tools/go.mod)
sdk=$(var SDK_VERSION)
sdk_sha=$(var SDK_SHA256)
dll_sha=$(var SIMCONNECT_SHA256)
url=$(var SDK_URL)
# The Makefile's reference, kept as it is: not for the shell to expand.
# shellcheck disable=SC2016
ref='$(SDK_VERSION)'
url=${url//"$ref"/$sdk}
geonames=$(var GEONAMES_URL)
for v in "$go" "$winres" "$sdk" "$sdk_sha" "$dll_sha" "$url" "$geonames"; do
  [[ -n "$v" ]] || { echo "::error::go.mod or the Makefile lack a pin the SBOM names"; exit 1; }
done
[[ $url == https://* && $url != *"${ref:0:2}"* ]] || { echo "::error::the Makefile's SDK_URL isn't an https URL of SDK_VERSION alone"; exit 1; }
jq -n --arg tag "$TAG" --arg repo "$REPO" --arg go "$go" --arg winres "$winres" \
  --arg sdk "$sdk" --arg sdkSHA "$sdk_sha" --arg dllSHA "$dll_sha" \
  --arg sdkURL "$url" \
  --arg geonamesURL "$geonames" --arg geonamesSHA "$GEONAMES_SHA256" \
  --arg run "${GITHUB_RUN_ID:-local-$(date -u +%s)}-${GITHUB_RUN_ATTEMPT:-1}" \
  --arg created "$(date -u +%Y-%m-%dT%H:%M:%SZ)" '
  def pkg($id; $name; $version; $url): {SPDXID: ("SPDXRef-" + $id), name: $name,
    versionInfo: $version, downloadLocation: $url, filesAnalyzed: false};
  def sha($v): {checksums: [{algorithm: "SHA256", checksumValue: $v}]};
  {
    spdxVersion: "SPDX-2.3", dataLicense: "CC0-1.0", SPDXID: "SPDXRef-DOCUMENT",
    name: ("SkyDemonConnect-" + $tag),
    documentNamespace: ("https://github.com/" + $repo + "/releases/tag/" + $tag + "/sbom-" + $run),
    creationInfo: {created: $created, creators: ["Tool: release.yml"]},
    packages: [
      pkg("app"; "SkyDemonConnect"; $tag; "https://github.com/" + $repo),
      pkg("go"; "go"; $go; "https://go.dev/dl/"),
      pkg("winres"; "github.com/tc-hib/go-winres"; $winres; "https://github.com/tc-hib/go-winres"),
      pkg("sdk"; "MSFS 2024 SDK Core Installer"; $sdk; $sdkURL) + sha($sdkSHA),
      pkg("simconnect"; "SimConnect.dll"; $sdk; "NOASSERTION") + sha($dllSHA),
      pkg("geonames"; "GeoNames cities500.zip"; "NOASSERTION"; $geonamesURL) + sha($geonamesSHA)
    ],
    relationships: [
      {spdxElementId: "SPDXRef-DOCUMENT", relationshipType: "DESCRIBES", relatedSpdxElement: "SPDXRef-app"},
      {spdxElementId: "SPDXRef-go", relationshipType: "BUILD_TOOL_OF", relatedSpdxElement: "SPDXRef-app"},
      {spdxElementId: "SPDXRef-winres", relationshipType: "BUILD_TOOL_OF", relatedSpdxElement: "SPDXRef-app"},
      {spdxElementId: "SPDXRef-app", relationshipType: "CONTAINS", relatedSpdxElement: "SPDXRef-simconnect"},
      {spdxElementId: "SPDXRef-simconnect", relationshipType: "GENERATED_FROM", relatedSpdxElement: "SPDXRef-sdk"},
      {spdxElementId: "SPDXRef-app", relationshipType: "GENERATED_FROM", relatedSpdxElement: "SPDXRef-geonames"}
    ]
  }' > "$1"
