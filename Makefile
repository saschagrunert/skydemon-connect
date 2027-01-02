GO ?= go

# go.mod's toolchain line is only a minimum: a newer local Go would build a
# different exe. This runs that exact one, downloading it if needed; set
# GOTOOLCHAIN to override.
GOTOOLCHAIN ?= $(shell sed -n 's/^toolchain //p' go.mod)
export GOTOOLCHAIN := $(GOTOOLCHAIN)
# A go.work above the checkout would change the build, e.g. its GODEBUG.
export GOWORK := off

# golangci-lint ships as a binary, not as a Go tool dependency (its authors
# advise against building it from source), so bump the version and the
# checksums below by hand. shellcheck, which actionlint runs on the
# workflows' scripts, ships binaries only too: bump it and its checksums by
# hand. typos, the spell checker CI runs as make typos, ships binaries
# only too: bump it and its checksums by hand. govulncheck, go-winres and
# actionlint are pinned in tools/go.mod, which Dependabot keeps current.
GOLANGCI_LINT_VERSION = 2.16.0
SHELLCHECK_VERSION = 0.12.0
TYPOS_VERSION = 1.53.0

# Prettier and ESLint, of the Markdown, YAML, JSON and the plugin's
# JavaScript, and tsc, of the plugin's scripts, run in the node image,
# which test-js can run node in as well, with their dependencies as
# tools/js/package-lock.json pins them, see
# JS_TOOL. The image is pinned by the digest of its index in
# tools/node/Containerfile, of which this takes the image of the first FROM
# line. Dependabot keeps both current, but for node's major versions: bump
# those by hand, to the next LTS.
# from_line is the image of the first FROM line of Containerfile $(1):
# the first word after FROM that isn't a flag, such as --platform=....
from_line = $(if $(wildcard $(1)),$(shell \
	awk '{ sub(/\r$$/, "") } $$1 == "FROM" { for (i = 2; i <= NF; i++) if ($$i !~ /^--/) \
	{ print $$i; break }; exit }' $(1)))
NODE_IMAGE := $(call from_line,tools/node/Containerfile)
# Expanded in the recipes that run the image only, so that make build
# works without it.
NODE_IMAGE_CHECKED = $(or $(NODE_IMAGE),$(error no FROM line in tools/node/Containerfile))

# Playwright's image, which make screenshots renders the EFB app's page
# in, with its Chromium and node, and its system's libraries: pinned by
# the digest of its index in tools/playwright/Containerfile, of the
# version of Playwright that tools/js/package-lock.json pins, which needs
# that image's Chromium. Bump both together, by hand: Dependabot leaves
# both alone, as it would bump each in a pull request of its own, and
# the weekly pins workflow warns of a newer release. The image's tag
# and digest are those of docker buildx imagetools inspect
# mcr.microsoft.com/playwright:v<version>-noble; the lock's, see
# JS_TOOL, with playwright@<version> --save-exact added to npm install.
# make screenshots fails while the two differ.
PLAYWRIGHT_IMAGE := $(call from_line,tools/playwright/Containerfile)
PLAYWRIGHT_IMAGE_CHECKED = $(or $(PLAYWRIGHT_IMAGE),$(error no FROM line in tools/playwright/Containerfile))
CONTAINER_RUNTIME ?= podman

# SHA-256 checksums for downloaded tools, named <TOOL>_SHA256_<os>_<arch>.
# Downloads fail when no checksum is pinned for the current platform.
# golangci-lint's, from the release's checksums.txt:
GOLANGCI_LINT_SHA256_linux_amd64 = 9bb2f6f4a1d527a30f4dbf185efcb6435e86578f3bef62eb0a476467ca15e758
GOLANGCI_LINT_SHA256_linux_arm64 = 528fd13315d32c624407cbd1f8e0193cbb469c3911ff5c998fbc5a40091e1066
GOLANGCI_LINT_SHA256_darwin_amd64 = 7710ab59de86192b35ec8426689c2f872a76ee4bd9bb32d1b5250a46bcdbe073
GOLANGCI_LINT_SHA256_darwin_arm64 = 8f3104e0d219eab74e020263cc3b7a19f5b8868bbf4778ccce2eaaa86bfe5bcf
GOLANGCI_LINT_SHA256_windows_amd64 = 56481aba18cd0c47d93598c85e369090375e83c0ee1da0b4e08f381d6cec8219
GOLANGCI_LINT_SHA256_windows_arm64 = f0441ab6d2510278e337ef9e5d62ad4e5bcc3ffc52828016054a19750448e420
# shellcheck's releases have no checksums file: these are the SHA-256
# digests GitHub shows for the release's .tar.gz and .zip assets, see
#   gh api repos/koalaman/shellcheck/releases/tags/v<version> \
#     --jq '.assets[] | "\(.name) \(.digest)"'
# Windows has an amd64 exe only, which Windows on arm64 emulates.
SHELLCHECK_SHA256_linux_amd64 = 11b3672390576d2dc9d7172d52d51a90f917100b07e0f840a1a96bcc6bc9294e
SHELLCHECK_SHA256_linux_arm64 = 67c620344c90f87fe229844d537bc45499c9e6bb93efeb136d0ccf05b6f51aed
SHELLCHECK_SHA256_darwin_amd64 = 5d7d970bb3b1f4bbc085bb832931732628969873df9e13678cd0204ab540fc65
SHELLCHECK_SHA256_darwin_arm64 = c014f7e5f766d68c9ce6f2cd322f8c2b7e531dc7ad7f008b30ec76b6d606a307
SHELLCHECK_SHA256_windows_amd64 = 42c9b96f4fe8a066c2895af28eb6ddfc95cc90ec17d0b7ddb8ced40237418507
SHELLCHECK_SHA256_windows_arm64 = $(SHELLCHECK_SHA256_windows_amd64)
# typos' releases have no checksums file either: these are the digests
# GitHub shows for its assets, see
#   gh api repos/crate-ci/typos/releases/tags/v<version> \
#     --jq '.assets[] | "\(.name) \(.digest)"'
TYPOS_SHA256_linux_amd64 = e9f7ad767336661a22b4977e929bdb8fef3d3d1ddb630e0cace651058e762681
TYPOS_SHA256_linux_arm64 = 836dc050ba38f728ec8ed35ecb6d47d2959a8a6a9f22003c2dac0e08e605f7e6
TYPOS_SHA256_darwin_amd64 = 5324d78ad8e0ee0579e515fdfb473c5730b5c76ebbc3da99832f5c48bd08e3b2
TYPOS_SHA256_darwin_arm64 = a4877e9ec7062dcd4115a65184c31452dbdc59f06e42c81e13a2230710d92717
TYPOS_SHA256_windows_amd64 = 275d91f4f695cd26a1f296154e4073ff1efbbe7ebbdd6d041ed5cd5dd96ebf1b
TYPOS_SHA256_windows_arm64 = 0f9b02f7f239fd09bcf0dca56fea07a23aec82d1cbd0f2d2b2eb1320de38eb48

BUILD_DIR := build

# Six more tries wait a minute in all, as curl doubles the wait each time:
# GitHub's file server has said 503 for longer than the seven seconds of three.
DOWNLOAD := curl -sSfL --retry 6

BINARY := $(BUILD_DIR)/SkyDemonConnect.exe
# Of v* tags only: the tags unstable-<version>, see
# .github/workflows/unstable.yml, aren't versions. Of the highest of them
# in the commit's history, a pre-release before its release, not the
# nearest: a lower tag after a higher pre-release, e.g. v1.2.4 after
# v1.3.0-rc.1, would make the builds after it older for the updates.
# DESCRIBE=--long names a tagged commit's build so too, as ci's bundle.
TOP_TAG = $(shell git -c versionsort.suffix=- tag --merged HEAD --list 'v[0-9]*' --sort=-version:refname 2>/dev/null | head -n 1)
VERSION ?= $(shell git describe --tags --match '$(or $(TOP_TAG),v[0-9]*)' --always $(DESCRIBE) --dirty 2>/dev/null || echo dev)
BUNDLE := $(BUILD_DIR)/SkyDemonConnect-$(VERSION).zip

# The MSFS 2024 SDK whose SimConnect.dll the release zip ships. To bump,
# take the "SDK Installer (Core)" of the newest entry in
# https://sdk.flightsimulator.com/msfs2024/files/sdk.json. On a mismatch,
# make bundle prints the actual SHA-256: check that the zip came from
# sdk.flightsimulator.com, pin it, and do the same for SimConnect.dll and
# the EULA.
SDK_VERSION = 1.8.3
SDK_URL = https://sdk.flightsimulator.com/msfs2024/files/installers/$(SDK_VERSION)/MSFS2024_SDK_Core_Installer_$(SDK_VERSION).zip
SDK_SHA256 = c09bf05341837f807dec238c0d3f8080877e0ea326c73af7c913cefe7f744a0f
SIMCONNECT_SHA256 = ebc3614adf47ce728aec4366e459a30b72fffa1e8b98c473356da1b91f19c35f
EULA_SHA256 = 8856e6201705a2e7b0097e9ab891f1e36c7944d52af1f5bcd4ceee6a3e69386c
SDK_DIR := $(BUILD_DIR)/sdk-$(SDK_VERSION)

# GeoNames' places of 500 people or more, which name SkyDemon's towns, see
# internal/places, in the app and on the planner's page. GeoNames makes
# cities500.zip anew each day, so there is no checksum to pin: genplaces
# writes the SHA-256 of the one it got into places.bin.gz, which
# SkyDemonConnect logs, and prints it in the build's log. The file is made
# anew when its generator or format changes: when a Go file of genplaces, or
# of a package of the module it imports, does, as go_sources has go list
# tell, relative to the checkout. It is asked only as make looks at
# $(PLACES), see .SECONDEXPANSION below, as it may take a moment.
GEONAMES_URL = https://download.geonames.org/export/dump/cities500.zip
GEONAMES_ZIP := $(BUILD_DIR)/cities500.zip
PLACES := $(BUILD_DIR)/places.bin.gz
PLACES_SOURCES = $(call go_sources,./internal/places/genplaces)
go_sources = $(patsubst $(shell sed -n 's/^module //p' go.mod)/%,%,$(shell \
	GOTOOLCHAIN=$(GOTOOLCHAIN) GOWORK=off $(HOST_GO) list -deps \
	-f '{{if not .Standard}}{{range .GoFiles}}{{$$.ImportPath}}/{{.}} {{end}}{{end}}' \
	$(1)))

# The planner's page, see make web: WEB_DIR is what is published, made of
# web/, of what web-wasm and web-airports write, Go's part of the page
# with Go's script to run it, and the airports, of PLACES, which name its
# towns, too, of the font the screenshots have, and of the example the page
# can show.
WEB_DIR := $(BUILD_DIR)/web
PLANNER_WASM := $(BUILD_DIR)/planner.wasm
WASM_EXEC := $(BUILD_DIR)/wasm_exec.js
WEB_AIRPORTS := $(BUILD_DIR)/airports.txt
WEB_AIRSPACE := $(BUILD_DIR)/airspace
WEB_FONTS = internal/plugin/screenshots/fonts
WEB_EXAMPLE = internal/webplan/testdata/example

# openAIP's reporting points, airports, radio aids and airspace of the whole
# world, for the planner's page: make web takes what is in OPENAIP_DIR, and makes
# the page without it where there is none, as in CI and for whoever has no key.
# pages.yml fetches it before, with the repository's secret OPENAIP_API_KEY: in a
# step of its own, so that nothing else sees the key, see fetchopenaip.
OPENAIP_DIR := $(BUILD_DIR)/openaip
# DFS's waypoints, radio aids, airfields, runways and obstacles of Germany,
# likewise, which need no key.
DFS_DIR := $(BUILD_DIR)/dfs
# The ground with the obstacles on it, see genobstacles.
WEB_TERRAIN := $(BUILD_DIR)/terrain

# OurAirports' lists of airfields, radio aids and runways, in the public
# domain, which name the points of SkyDemon's routes on the planner's page, as
# openAIP's reporting points do, and say what a flight takes off from, see
# genairports. They change each day, as GeoNames' places do, so there is no
# checksum to pin either: genairports prints theirs.
OURAIRPORTS_URL = https://raw.githubusercontent.com/davidmegginson/ourairports-data/main
OURAIRPORTS_AIRPORTS := $(BUILD_DIR)/ourairports-airports.csv
OURAIRPORTS_NAVAIDS := $(BUILD_DIR)/ourairports-navaids.csv
OURAIRPORTS_RUNWAYS := $(BUILD_DIR)/ourairports-runways.csv
WEB_AIRPORTS_SOURCES = $(call go_sources,./internal/webplan/genairports)

# The world's airspace by openAIP, whose licence is in NOTICE.md. Without that
# file, as on a PC and for a pull request, the page knows of no airspace, and
# says so, see genairspace.
OPENAIP_AIRSPACES = $(wildcard $(OPENAIP_DIR)/airspaces.json)
WEB_AIRSPACE_SOURCES = $(call go_sources,./internal/airspace/genairspace)

# No build ID: it hashes the compiler's identity too, which for a release
# is its version string, but which a distribution's build of that release
# may change. Without it, the same commit and VERSION give the same exe
# with any unpatched build of the same Go release; GOTOOLCHAIN above
# downloads the official one unless the local go is exactly that version.
# A patched Go, e.g. a FIPS build, may still give another exe, and one
# built with a default GOEXPERIMENT is refused, see check_go_env.
LDFLAGS := -s -w -H windowsgui -buildid= -X main.version=$(VERSION)

# The release exe runs on every x86-64 CPU, without the FIPS module,
# whatever the environment or go env -w set; GOWORK is off above.
# GOFLAGS, e.g. -tags, and GOEXPERIMENT would change it too, but an empty
# one given here doesn't override go env -w, so a build refuses either,
# before it builds anything: see check_go_env.
WINDOWS_GO := GOOS=windows GOARCH=amd64 GOAMD64=v1 GOFIPS140=off CGO_ENABLED=0 $(GO)
# The Go part of the planner's page is built alike, for browsers.
WASM_GO := GOOS=js GOARCH=wasm GOWASM= GOFIPS140=off CGO_ENABLED=0 $(GO)
# check_go_env fails unless go $(1) sees neither GOFLAGS nor GOEXPERIMENT.
# A toolchain built with a default GOEXPERIMENT shows it always.
check_go_env = set="$$($(1) env GOFLAGS GOEXPERIMENT)" && \
	{ [ -z "$$set" ] || { echo "ERROR: unset GOFLAGS and GOEXPERIMENT (also go env -u) to build the release exe," \
	"or use a Go built without a default GOEXPERIMENT:" $$set >&2; exit 1; }; }

# The exe's icon and version resource, which Explorer, SmartScreen, the
# firewall prompt and Task Manager show. Windows wants a numeric file
# version: v1.2.3 becomes 1.2.3.0, anything else 0.0.0.0.
SYSO := cmd/skydemon-connect/rsrc_windows_amd64.syso
FILE_VERSION := $(or $(shell echo "$(VERSION)" | sed -nE 's/^v?([0-9]+)\.([0-9]+)\.([0-9]+).*/\1.\2.\3.0/p'),0.0.0.0)

# Go's names for the host, which also name the golangci-lint downloads. Not
# OS and ARCH: Windows sets OS=Windows_NT in every environment. Every Go
# names the host alike, so the local one answers, without downloading the
# toolchain of go.mod, e.g. for make verify-format, which needs no Go.
# Without Go, uname's names are made Go's, so that make typos, which needs
# no Go either, downloads the host's typos; one uname doesn't name stays
# empty, and a download for it fails as one without a pinned checksum.
HOST_OS := $(or $(shell GOTOOLCHAIN=local $(GO) env GOHOSTOS 2>/dev/null),$(shell \
	case "$$(uname -s 2>/dev/null)" in \
	(Linux) echo linux;; (Darwin) echo darwin;; (MINGW*|MSYS*|CYGWIN*) echo windows;; esac))
HOST_ARCH := $(or $(shell GOTOOLCHAIN=local $(GO) env GOHOSTARCH 2>/dev/null),$(shell \
	case "$$(uname -m 2>/dev/null)" in \
	(x86_64|amd64) echo amd64;; (aarch64|arm64) echo arm64;; esac))

# The build's own tools run here, also when GOOS=windows is exported.
HOST_GO := GOOS=$(HOST_OS) GOARCH=$(HOST_ARCH) $(GO)

# Executables on a Windows host need .exe, and golangci-lint and
# shellcheck ship as zips there.
EXE := $(if $(filter windows,$(HOST_OS)),.exe)
GOLANGCI_LINT_ARCHIVE := $(if $(filter windows,$(HOST_OS)),zip,tar.gz)
SHELLCHECK_ARCHIVE := $(if $(filter windows,$(HOST_OS)),zip,tar.gz)
TYPOS_ARCHIVE := $(if $(filter windows,$(HOST_OS)),zip,tar.gz)
# unpack extracts file $(2) from archive $(1) into $(BUILD_DIR), without
# its folders. Zips by Windows' own tar (bsdtar), as Git Bash's or
# MSYS2's (GNU) can't read them, and Git Bash may lack unzip.
WINDOWS_TAR = "$$(cygpath -u "$$SYSTEMROOT")/System32/tar.exe"
unpack = $(if $(filter windows,$(HOST_OS)),$(WINDOWS_TAR) -xf $(1) -C $(BUILD_DIR) --strip-components=$$(($(words $(subst /, ,$(2)))-1)) $(2),tar -xzf $(1) -C $(BUILD_DIR) --strip-components=1 $(2))

# The code is mostly Windows-only (SimConnect, Win32 tray), so it is
# linted for both: the host run never loads *_windows.go files. Windows
# as the release builds it, amd64, the only one with the SimConnect
# bindings, also on an arm64 host; the host as it is, unless Windows.
LINT_TARGETS = $(sort $(if $(filter windows,$(HOST_OS)),,$(HOST_OS)/$(HOST_ARCH)) windows/amd64)

# A GOLANGCI_LINT, SHELLCHECK or TYPOS given from outside, e.g.
# GOLANGCI_LINT=golangci-lint for one on the PATH, is used as it is; the
# default is downloaded.
GOLANGCI_LINT ?= $(BUILD_DIR)/golangci-lint-$(GOLANGCI_LINT_VERSION)$(EXE)
SHELLCHECK ?= $(BUILD_DIR)/shellcheck-$(SHELLCHECK_VERSION)$(EXE)
TYPOS ?= $(BUILD_DIR)/typos-$(TYPOS_VERSION)$(EXE)

COLOR := \033[36m
NOCOLOR := \033[0m

# check_sha256 checks a file against an expected SHA-256 checksum and,
# unless a third argument is given, removes it on mismatch.
# Usage: $(call check_sha256,file,checksum[,keep])
define check_sha256
	if command -v sha256sum >/dev/null 2>&1; then \
		actual="$$(sha256sum "$(1)" | cut -d ' ' -f 1)"; \
	else \
		actual="$$(shasum -a 256 "$(1)" | cut -d ' ' -f 1)"; \
	fi; \
	if [ "$$actual" != "$(2)" ]; then \
		echo "ERROR: SHA-256 mismatch for $(1): expected $(2), got $$actual" >&2; \
		$(if $(3),,rm -f "$(1)";) \
		exit 1; \
	fi
endef

# need_checksum fails before a tool's download without a SHA-256
# checksum pinned for it on the current OS and architecture, and says to
# install the tool and run the target with it, the second argument.
# Usage:
#   $(call need_checksum,TOOL,make lint GOLANGCI_LINT=golangci-lint)
define need_checksum
	if [ -z "$($(1)_SHA256_$(HOST_OS)_$(HOST_ARCH))" ]; then \
		echo "ERROR: no pinned SHA-256 checksum for $(1) on $(HOST_OS)/$(HOST_ARCH);" \
			"install it and run $(2)" >&2; \
		exit 1; \
	fi
endef

# verify_checksum checks a downloaded tool against the SHA-256 checksum
# pinned for the current OS and architecture, see need_checksum.
# Usage:
#   $(call verify_checksum,file,TOOL)
define verify_checksum
	$(call check_sha256,$(1),$($(2)_SHA256_$(HOST_OS)_$(HOST_ARCH)))
endef

.PHONY: all
all: build ## Build the Windows binary

.PHONY: help
help: ## Display this help
	@awk 'BEGIN { FS = ":.*##"; printf "\nUsage:\n  make $(COLOR)<target>$(NOCOLOR)\n\n" } \
		/^[a-zA-Z0-9_-]+:.*?##/ { printf "  $(COLOR)%-17s$(NOCOLOR) %s\n", $$1, $$2 }' $(MAKEFILE_LIST)

# The exe has the plugin's scripts without their comments, nearly half of
# them, on the same lines: go build takes these in the place of the
# package's, which every other build, and the tests, use as they are.
BARE_SCRIPTS = $(BUILD_DIR)/scripts

.PHONY: build $(BINARY)
build: $(BINARY) ## Build build/SkyDemonConnect.exe (Windows, GUI subsystem)

# The resource is made in the same shell as the build, whose trap removes
# it however that ends, also when interrupted: left in the source tree, it
# would go into every later Windows go build or go test, with this build's
# version.
$(BINARY): $(BUILD_DIR)/go-winres$(EXE)
	@mkdir -p $(BUILD_DIR)
	@$(call check_go_env,$(WINDOWS_GO))
	trap 'rm -f $(SYSO)' EXIT; trap 'exit 1' HUP INT TERM; \
	$(HOST_GO) run ./internal/icon/genpng $(BUILD_DIR)/icon.png && \
	$(BUILD_DIR)/go-winres$(EXE) simply --arch amd64 --manifest gui --icon $(BUILD_DIR)/icon.png \
		--product-name SkyDemonConnect --file-description SkyDemonConnect \
		--original-filename SkyDemonConnect.exe --copyright "The SkyDemonConnect Authors" \
		--product-version "$(VERSION)" --file-version $(FILE_VERSION) \
		--out cmd/skydemon-connect/rsrc && \
	$(HOST_GO) run ./internal/plugin/genscripts -dir internal/plugin -strip $(BARE_SCRIPTS) && \
	$(WINDOWS_GO) build -trimpath -buildvcs=false -overlay $(BARE_SCRIPTS)/overlay.json \
		-ldflags "$(LDFLAGS)" -o $(BINARY) ./cmd/skydemon-connect

$(BUILD_DIR)/go-winres$(EXE): tools/go.mod tools/go.sum
	@$(call check_go_env,$(HOST_GO))
	@mkdir -p $(BUILD_DIR)
	cd tools && $(HOST_GO) build -o $(abspath $(BUILD_DIR))/go-winres$(EXE) github.com/tc-hib/go-winres

.PHONY: bundle
bundle: $(BUNDLE) ## Zip the exe with SimConnect.dll from the MSFS SDK and the places (needs msiextract)

# The files of the checkout that the zip ships. Those in docs keep their
# folder, so that the README's links to them work: every page there, so
# that a new one ships too, and release.yml's notes link each, which
# internal/update's tests check. Those git tracks, so that a page not
# committed yet stays out; all there are outside a checkout.
# docs/development.md is for developers and stays out: the shipped pages
# link it on GitHub. So do the screenshots, see make screenshots, which
# would make each update's download larger by a tenth: the shipped pages
# show their alt texts, GitHub the images.
BUNDLE_DOCS := $(shell git ls-files ':(glob)docs/*.md' 2>/dev/null)
BUNDLE_FILES = README.md \
	$(filter-out docs/development.md,$(sort $(or $(BUNDLE_DOCS),$(wildcard docs/*.md)))) \
	LICENSE NOTICE.md

# The entries get SOURCE_DATE_EPOCH, or else the commit's time, so the same
# commit gives the same zip on the same day: places.bin.gz is of the day's
# GeoNames data.
# The SDK files are checked again, as they may come from an earlier build;
# on a mismatch they are removed, to be extracted anew.
$(BUNDLE): $(BINARY) $(SDK_DIR)/SimConnect.dll $(PLACES) $(BUNDLE_FILES)
	@( $(call check_sha256,$(SDK_DIR)/SimConnect.dll,$(SIMCONNECT_SHA256),keep) ) && \
		( $(call check_sha256,$(SDK_DIR)/MSFS SDK EULA.pdf,$(EULA_SHA256),keep) ) || \
		{ rm -f $(SDK_DIR)/SimConnect.dll "$(SDK_DIR)/MSFS SDK EULA.pdf"; exit 1; }
	$(HOST_GO) run ./internal/zipfiles $@ "$${SOURCE_DATE_EPOCH:-$$(git log -1 --format=%ct)}" \
		$(BINARY) $(SDK_DIR)/SimConnect.dll "$(SDK_DIR)/MSFS SDK EULA.pdf" $(PLACES) \
		$(foreach f,$(BUNDLE_FILES),$(if $(findstring /,$(f)),$(f)=$(f),$(f)))

# The SDK installer is an MSI with external cabinets; msiextract unpacks
# all of it, of which two files are kept.
# The download is kept on a checksum mismatch, so that a bump needs it once.
$(SDK_DIR)/SimConnect.dll:
	@for tool in curl unzip msiextract; do \
		command -v $$tool >/dev/null || { echo "ERROR: make bundle needs $$tool" >&2; exit 1; }; \
	done
	@[ -n "$(SDK_SHA256)" ] && [ -n "$(EULA_SHA256)" ] && [ -n "$(SIMCONNECT_SHA256)" ] || \
		{ echo "ERROR: SDK_SHA256, EULA_SHA256 and SIMCONNECT_SHA256 must be pinned" >&2; exit 1; }
	rm -rf $(SDK_DIR)/msi $(SDK_DIR)/files
	mkdir -p $(SDK_DIR)/msi
	[ -f $(SDK_DIR)/sdk.zip ] || $(DOWNLOAD) -o $(SDK_DIR)/sdk.zip.part "$(SDK_URL)"
	[ -f $(SDK_DIR)/sdk.zip ] || mv $(SDK_DIR)/sdk.zip.part $(SDK_DIR)/sdk.zip
	@$(call check_sha256,$(SDK_DIR)/sdk.zip,$(SDK_SHA256),keep)
	unzip -q -j $(SDK_DIR)/sdk.zip -d $(SDK_DIR)/msi
	cd $(SDK_DIR)/msi && msiextract -C ../files *.msi >/dev/null
	cp "$(SDK_DIR)/files/MSFS 2024 SDK/Licenses/MSFS SDK EULA.pdf" $(SDK_DIR)/
	@$(call check_sha256,$(SDK_DIR)/MSFS SDK EULA.pdf,$(EULA_SHA256))
	cp "$(SDK_DIR)/files/MSFS 2024 SDK/SimConnect SDK/lib/SimConnect.dll" $(SDK_DIR)/
	@$(call check_sha256,$(SDK_DIR)/SimConnect.dll,$(SIMCONNECT_SHA256))
	rm -rf $(SDK_DIR)/msi $(SDK_DIR)/files $(SDK_DIR)/sdk.zip

.PHONY: places
places: $(PLACES) ## Make build/places.bin.gz of GeoNames' cities500, for the towns' names (needs curl)

# The download goes once the file is made, which make bundle then takes.
# The second expansion lists PLACES_SOURCES only for this rule.
.SECONDEXPANSION:
$(PLACES): $$(PLACES_SOURCES)
	@command -v curl >/dev/null || { echo "ERROR: make places needs curl" >&2; exit 1; }
	@mkdir -p $(BUILD_DIR)
	$(DOWNLOAD) -o $(GEONAMES_ZIP).part "$(GEONAMES_URL)"
	mv $(GEONAMES_ZIP).part $(GEONAMES_ZIP)
	$(HOST_GO) run ./internal/places/genplaces $(GEONAMES_ZIP) $@
	rm -f $(GEONAMES_ZIP)

# With the script of the same Go that starts it: another Go's may not fit.
# cp -f, as Go's module cache, where it may be of, has it read-only. A
# package that brings net/http with it would make it twice as large. It doesn't
# hold the version, see cmd/web: the same Go gives the same file.
.PHONY: web-wasm
web-wasm: ## Build the Go part of the planner's page, build/planner.wasm
	@$(call check_go_env,$(WASM_GO))
	@! $(WASM_GO) list -deps ./cmd/web | grep -qx net/http || \
		{ echo "ERROR: net/http is in the page's binary, see go list -deps of cmd/web" >&2; exit 1; }
	@mkdir -p $(BUILD_DIR)
	$(WASM_GO) build -trimpath -buildvcs=false \
		-ldflags "-s -w -buildid=" -o $(PLANNER_WASM) ./cmd/web
	cp -f "$$($(GO) env GOROOT)/lib/wasm/wasm_exec.js" $(WASM_EXEC)

.PHONY: web-openaip
web-openaip: ## Fetch openAIP's data for the planner's page into build/openaip (needs OPENAIP_API_KEY)
	$(HOST_GO) run ./internal/webplan/fetchopenaip $(OPENAIP_DIR)

.PHONY: web-dfs
web-dfs: ## Fetch DFS's data for the planner's page into build/dfs
	$(HOST_GO) run ./internal/webplan/fetchdfs $(DFS_DIR)

# For the branch gafor, which the page asks for it, see gafor.yml: a build of the
# page has none. In GAFOR_HAS, of the environment, is when the run began that
# there is one of already, e.g. 2027-01-02T15:00:00Z: without a newer run it
# makes none.
.PHONY: gafor
gafor: ## Work out the GAFOR of DWD's newest weather model, build/gafor.json
	$(HOST_GO) run ./internal/gafor/fetchgafor web/gafor/places.json $(BUILD_DIR)/gafor.json "$$GAFOR_HAS"

.PHONY: web-airports
web-airports: $(WEB_AIRPORTS) ## Make the airports of the planner's page, build/airports.txt (needs curl)

$(WEB_AIRPORTS): $$(WEB_AIRPORTS_SOURCES) $(wildcard $(OPENAIP_DIR)/reporting-points.json $(DFS_DIR)/waypoints.xml)
	@command -v curl >/dev/null || { echo "ERROR: make web-airports needs curl" >&2; exit 1; }
	@mkdir -p $(BUILD_DIR)
	$(DOWNLOAD) -o $(OURAIRPORTS_AIRPORTS) "$(OURAIRPORTS_URL)/airports.csv"
	$(DOWNLOAD) -o $(OURAIRPORTS_NAVAIDS) "$(OURAIRPORTS_URL)/navaids.csv"
	$(DOWNLOAD) -o $(OURAIRPORTS_RUNWAYS) "$(OURAIRPORTS_URL)/runways.csv"
	$(HOST_GO) run ./internal/webplan/genairports $(OURAIRPORTS_AIRPORTS) $(OURAIRPORTS_NAVAIDS) \
		$(OURAIRPORTS_RUNWAYS) $(OPENAIP_DIR) $(DFS_DIR) $@

.PHONY: web-airspace
web-airspace: $(WEB_AIRSPACE)/N40E000.gz ## Make the airspace of the planner's page, build/airspace

# All tiles are made at once, so one stands for all of them.
$(WEB_AIRSPACE)/N40E000.gz: $$(WEB_AIRSPACE_SOURCES) $(OPENAIP_AIRSPACES)
	$(HOST_GO) run ./internal/airspace/genairspace $(OPENAIP_DIR)/airspaces.json $(WEB_AIRSPACE)

# NOTICE.md goes with it, as it has the licences of the font and of what
# planner.wasm contains. A build before leaves its app-<hash> folder in
# WEB_DIR, which nothing links any more, until make clean. pages.yml builds
# in a new checkout, and adds the one folder of what is published.
.PHONY: web
web: web-wasm web-airports web-airspace places ## Build the planner's page into build/web (needs curl)
	$(HOST_GO) run ./internal/terrain/genobstacles web/terrain $(WEB_TERRAIN) $(wildcard $(DFS_DIR)/obstacles.xml)
	$(HOST_GO) run ./internal/webplan/gensite $(WEB_DIR) '$(VERSION)' web \
		$(PLANNER_WASM)=planner.wasm $(WASM_EXEC)=wasm_exec.js $(WEB_AIRPORTS)=airports.txt \
		$(PLACES)=places.bin.gz $(WEB_AIRSPACE)=airspace \
		$(WEB_TERRAIN)=terrain $(WEB_FONTS)=fonts $(WEB_EXAMPLE)=example NOTICE.md=notice.txt

# On this PC only, with the types and in the folder GitHub Pages has it.
WEB_PORT ?= 8080
.PHONY: web-serve
web-serve: web ## Build the planner's page and show it on this PC, at WEB_PORT (needs curl and node)
	@command -v $(firstword $(NODE)) >/dev/null || { echo "ERROR: $(firstword $(NODE)) not found: install Node.js" >&2; exit 1; }
	$(NODE) web/test/serve.js $(WEB_DIR) $(WEB_PORT)

.PHONY: verify-version
# A host build with the exe's own LDFLAGS, but -H windowsgui, which only
# a Windows binary takes: go version -m can't check the exe itself, since
# -trimpath leaves -ldflags out of its build info. An exe that says dev
# would never confirm an update to it, see internal/update.
# On Windows -version shows a message box, so this runs elsewhere only.
verify-version: ## Verify that the exe's -ldflags still set the version (not on Windows)
	@[ "$(HOST_OS)" != windows ] || { echo "ERROR: verify-version needs a non-Windows host" >&2; exit 1; }
	@$(call check_go_env,$(HOST_GO))
	$(HOST_GO) run -trimpath -buildvcs=false -ldflags "$(filter-out -H windowsgui,$(LDFLAGS))" \
		./cmd/skydemon-connect -version | grep -qxF 'SkyDemonConnect $(VERSION)' || \
		{ echo "ERROR: LDFLAGS don't make -version say $(VERSION)" >&2; exit 1; }

# The zip's exe must hold its version in plain ASCII, as -ldflags' -X
# sets it, see verify-version, which the release and unstable workflows
# check of the zip they sign. No longer string holds it: -version joins
# it at run time. So a version that is in every exe anyway, e.g. v1.0.0
# of Go's own crypto/internal/entropy/v1.0.0 paths, which a dev exe
# holds too, passes regardless; verify-version checks the -X itself.
.PHONY: verify-bundle-version
verify-bundle-version:
	@unzip -p '$(BUNDLE)' SkyDemonConnect.exe | grep -aqF -- '$(VERSION)' || \
		{ echo "ERROR: SkyDemonConnect.exe in $(BUNDLE) doesn't hold its version, $(VERSION)" >&2; exit 1; }

# The version make builds, e.g. for the release workflow's dry run, and
# which unstable.yml checks ci's zip is named by.
.PHONY: version
version:
	@echo '$(VERSION)'

# The newest version tag without a pre-release in the history of AT, a
# commit, none before the first: where GitHub's notes of a release, or
# of an unstable build, start. Left to GitHub, they may start at an
# unstable-* tag, see .github/workflows/unstable.yml.
AT ?= HEAD
.PHONY: last-release
last-release:
	@tags=$$(git tag --merged '$(AT)' --list 'v[0-9]*' --sort=-version:refname) && \
		{ printf '%s\n' "$$tags" | grep -m1 -xE 'v[0-9]+\.[0-9]+\.[0-9]+' || true; }

# The race detector needs cgo and a C compiler; RACE= turns it off.
RACE ?= -race
# What test-go builds the tests with: the race detector, and the coverage
# of every package, see below. test-sim builds with the same, so that
# after test-go it compiles nothing anew.
GO_COVER = -coverpkg=./... -covermode=atomic
GO_TEST_BUILD = $(RACE) $(GO_COVER)

# Without test-wasm on Windows, whose paths Go's script for node can't take.
.PHONY: test
test: test-js $(if $(filter windows,$(HOST_OS)),,test-wasm) test-go ## Run test-js, test-wasm (not on Windows), then test-go

.PHONY: test-go
# ci.yml's test jobs run it on Linux and, in Git Bash, on Windows; its js
# job runs test-js, with the pinned node. A test binary that runs longer
# than -timeout panics with the test and every goroutine's stack, before
# the job's own timeout cancels it without either.
# The coverage is of every package by the tests of all, -coverpkg=./...:
# code that one package's tests run through another's counts, so that
# what none runs stands out, not what only its own package's tests miss.
# Each package's line tells its share of all, the profile's total, as
# go tool cover -func=build/coverage.out tells it, what all reach.
# go test starts the packages in the order given, and tests one named twice
# once: those that take longest first, internal/update on Windows, the
# others on Linux, not alone at the end.
SLOW_PACKAGES = ./internal/update ./internal/plugin/simtest ./internal/routeserver/formopen
# UNRACED_PACKAGES run first, without the race detector: they start no
# goroutine, so that it finds nothing in them, and it took internal/webplan
# six times as long, near the -timeout. Their profile goes behind the
# others', without its first line, the mode: a block that is in it twice
# counts once, as those of two packages' tests do already.
UNRACED_PACKAGES = ./internal/webplan ./internal/terrain ./internal/geoid
test-go: ## Run the Go tests with the race detector and coverage
	@mkdir -p $(BUILD_DIR)
	$(GO) test $(GO_COVER) -count=1 -shuffle=on -timeout 5m \
		-coverprofile=$(BUILD_DIR)/coverage-unraced.out $(UNRACED_PACKAGES)
	$(GO) test $(GO_TEST_BUILD) -count=1 -shuffle=on -timeout 5m \
		-coverprofile=$(BUILD_DIR)/coverage.out $(SLOW_PACKAGES) \
		$$($(GO) list ./... | grep -vxF "$$($(GO) list $(UNRACED_PACKAGES))")
	tail -n +2 $(BUILD_DIR)/coverage-unraced.out >> $(BUILD_DIR)/coverage.out

# The fuzz tests, which test-go runs on their seeds only, each for FUZZTIME,
# on inputs made up by Go, see docs/development.md.
FUZZTIME ?= 30s
.PHONY: fuzz
fuzz: ## Fuzz what parses what comes from outside, half a minute for each of the fuzz tests
	GO='$(GO)' FUZZTIME='$(FUZZTIME)' tools/ci/fuzz.sh

# The plugin's JavaScript runs in the sim only. node checks the syntax of
# every script of the package and runs the unit tests in
# internal/plugin/jstest, which load the scripts unchanged, with stand-ins
# for the sim's globals, and stay out of the package, and the simulated
# flights in internal/plugin/simtest, which run both scripts together
# through whole flights, see test-sim. NODE is the node on the PATH;
# NODE='$(NODE_IN_IMAGE)' runs the one of the pinned node image instead,
# without a network, as CI's js job does. JS_COVERAGE=1 also writes the
# coverage of the package's scripts to build/js-lcov.info, for Codecov: of
# the scripts, not of their fragments in internal/plugin/src, so a shared
# fragment's lines count in each.
NODE ?= node
NODE_IN_IMAGE = $(CONTAINER_RUNTIME) run --rm --network none -v "$(CURDIR)":/w:z -w /w \
	$(CONTAINER_USER) --entrypoint node $(NODE_IMAGE_CHECKED)
JS_FILES = $(shell find internal/plugin/package -name '*.js' | sort)
JS_TESTS = $(sort $(wildcard internal/plugin/jstest/*.test.js)) \
	$(sort $(wildcard internal/plugin/simtest/*.test.js))
# BARE_TESTS run once more, of the scripts without their comments, see
# BARE_SCRIPTS: the largest of each script.
BARE_TESTS = $(patsubst %,internal/plugin/jstest/%.test.js,route-plugin g3000-g3x efb-view efb-sender)
JS_COVERAGE ?=
# JS_TEST_TIMEOUT, in ms, ends a test that still runs after it, e.g. as it
# waits for a timer it doesn't run, and names it, rather than leave it to
# the CI job's limit; a node before 24 ends the test's whole file instead,
# the longest of which takes up to two minutes on CI's Windows runner.
# What a test leaves behind, e.g. a timer or a browser, would keep its file
# running: jstest/leftover.js ends that. A test that never waits, as an
# endless loop, runs on with a newer node: that is left to the job's limit.
JS_TEST_TIMEOUT = 180000
JS_TEST_FLAGS = --require ./internal/plugin/jstest/leftover.js --test-timeout=$(JS_TEST_TIMEOUT)
RUN_JS_TESTS = $(JS_TEST_FLAGS) --test
JS_COVERAGE_FLAGS = --experimental-test-coverage \
	--test-coverage-include='internal/plugin/package/**' \
	--test-reporter=spec --test-reporter-destination=stdout \
	--test-reporter=lcov --test-reporter-destination=$(BUILD_DIR)/js-lcov.info
# NO_NODE is what test-js says without its node, before make test's Go
# tests run.
NO_NODE = $(firstword $(NODE)) not found: install Node.js, or run \
	make test-js NODE='\$$(NODE_IN_IMAGE)' with podman (or CONTAINER_RUNTIME=docker)

# The tests load the scripts of the package, which go generate makes of
# internal/plugin/src: test-js first checks that they are up to date, so
# that a fragment edited without go generate fails here, not after the
# tests passed on the scripts before it, also in CI's js job, which sets
# up go.mod's Go for it. Without go, it says so, and test-go's run of the
# same test checks it. go test passes when no test matches -run: a renamed
# test would check nothing, so its PASS line must be there.
.PHONY: test-js
test-js: ## Check the plugin's JavaScript, run its unit tests and fly its simulated flights (needs node)
	@command -v $(firstword $(NODE)) >/dev/null || { echo "ERROR: $(NO_NODE)" >&2; exit 1; }
	$(if $(JS_FILES),,$(error no plugin JavaScript found, e.g. with Windows' find first on the PATH))
	$(if $(filter internal/plugin/jstest/%,$(JS_TESTS)),,$(error no JavaScript tests found in internal/plugin/jstest))
	$(if $(filter internal/plugin/simtest/%,$(JS_TESTS)),,$(error no simulated flights found in internal/plugin/simtest))
	@if command -v $(firstword $(GO)) >/dev/null; then \
		out=$$($(HOST_GO) test -count=1 -run '^TestScriptsUpToDate$$' -v ./internal/plugin/genscripts); \
		status=$$?; printf '%s\n' "$$out"; [ "$$status" -eq 0 ] || exit "$$status"; \
		printf '%s\n' "$$out" | grep -q -- '--- PASS: TestScriptsUpToDate' || \
			{ echo "ERROR: TestScriptsUpToDate didn't run" >&2; exit 1; }; \
	else echo "$(firstword $(GO)) not found: the scripts aren't checked against internal/plugin/src"; fi
	@set -e; for f in $(JS_FILES); do echo "node --check $$f"; $(NODE) --check "$$f"; done
	@$(if $(JS_COVERAGE),mkdir -p $(BUILD_DIR))
	$(NODE) $(RUN_JS_TESTS) $(if $(JS_COVERAGE),$(JS_COVERAGE_FLAGS)) $(JS_TESTS)
	@if command -v $(firstword $(GO)) >/dev/null; then \
		$(HOST_GO) run ./internal/plugin/genscripts -dir internal/plugin -strip $(BARE_SCRIPTS); \
	fi
	@if [ -d $(BARE_SCRIPTS) ]; then \
		echo "Some of the scripts as the exe has them, see BARE_SCRIPTS:"; \
		$(NODE) --require ./internal/plugin/jstest/bare.js $(RUN_JS_TESTS) $(BARE_TESTS); \
	fi

# The simulated flights of internal/plugin/simtest, see
# docs/development.md, fly in two tiers. test-js flies the first, in node
# alone, against a scripted stand-in for SkyDemonConnect. test-go flies
# the second with the Go tests, against the real route server and flight
# tracker, by a node it starts: without node on the PATH that test is
# skipped, or with one too old for it, see sim_test.go's nodeMajor, and
# it is on Windows, where it isn't run yet. This flies the second alone,
# and fails where it would be skipped, by SIMTEST_REQUIRED, which
# ci.yml's test job sets for test-go on Linux: skipped, it would pass for
# nothing. It writes no coverage: test-go's is of all the tests. As
# test-go, it ends a run that hangs after five minutes.
.PHONY: test-sim
test-sim: ## Fly the simulated flights against the real route server (needs node and what test-go needs, not on Windows)
	SIMTEST_REQUIRED=1 $(GO) test $(GO_TEST_BUILD) -count=1 -timeout 5m -v ./internal/plugin/simtest

# The planner's Go part as its page runs it, as WebAssembly: its tests, by
# Go's own script for node, each in its package's folder, as go test runs
# them. They are built into BUILD_DIR, so that NODE may be the node image's,
# which sees only the checkout. The environment is emptied before, as Go's
# script passes it on and takes some 12 KB of it at most. Then the scripts
# of WASM_JS_TESTS ask planner.wasm itself what the page asks it, and
# compare its answers with web/planner.d.ts.
WASM_TESTS = internal/airspace internal/balance internal/distances internal/peaks internal/terrain internal/tiles internal/webplan cmd/web
WASM_TEST_DIR := $(BUILD_DIR)/wasm-test
WASM_JS_TESTS = $(sort $(wildcard cmd/web/jstest/*.test.js))

.PHONY: test-wasm
test-wasm: web-wasm ## Run the tests of the planner's Go part as WebAssembly in node, and try what the page gets of it (not on Windows)
	@command -v $(firstword $(NODE)) >/dev/null || { echo "ERROR: $(subst make test-js,make test-wasm,$(NO_NODE))" >&2; exit 1; }
	@mkdir -p $(WASM_TEST_DIR)
	cp -f "$$($(GO) env GOROOT)"/lib/wasm/wasm_exec*.js $(WASM_TEST_DIR)/
	@set -e; for dir in $(WASM_TESTS); do \
		echo "GOOS=js GOARCH=wasm go test ./$$dir"; \
		$(WASM_GO) test -c -o $(WASM_TEST_DIR)/test.wasm "./$$dir"; \
		$(NODE) --stack-size=8192 \
			--import "data:text/javascript,process.chdir('$$dir');process.env={}" \
			$(WASM_TEST_DIR)/wasm_exec_node.js ../../$(WASM_TEST_DIR)/test.wasm \
			-test.shuffle=on -test.timeout=5m; \
	done
	$(if $(WASM_JS_TESTS),,$(error no JavaScript tests found in cmd/web/jstest))
	$(NODE) $(RUN_JS_TESTS) $(WASM_JS_TESTS)

# The planner's page as it is published, in the Chromium and the WebKit of
# Playwright's image, and a few tests in its Firefox, see
# web/test/browsers.js, after the tests of its scripts in that image's node,
# *.test.js there.
# WEB_TOOL is node there, which finds Playwright, of tools/js, by NODE_PATH.
# DRAW_SWEEP=full, given to make, has it look at every drawing, see
# web/test/draw.browser.js. WEB_PART=2/4 has it run the second of four
# parts of the tests, as each of CI's jobs runs one, see
# web/test/browsers.js: those of the scripts, a second in all, are in the
# first. WEB_SPLIT names a file with the times they took before, which the
# parts are made by then, see web/test/parts.js. How long each took now is
# in build/web-times.
WEB_PART ?=
WEB_TIMES_DIR := $(BUILD_DIR)/web-times
WEB_TIMES_MOUNT = -e WEB_TIMES=/times -v "$(CURDIR)/$(WEB_TIMES_DIR):/times:rw,z"
# WEB_COVERAGE=1, given to make, has Chromium count the lines of the page's
# scripts that the tests run, see web/test/coverage.js: each test file leaves
# its counts in build/web-coverage, and, where all of them ran, not a part,
# they are added up there as lcov.info, with a table of it.
WEB_COVERAGE ?=
WEB_COVERAGE_DIR := $(BUILD_DIR)/web-coverage
WEB_COVERAGE_FLAGS = -e WEB_COVERAGE=/cov -v "$(CURDIR)/$(WEB_COVERAGE_DIR):/cov:rw,z"
WEB_COVERAGE_MOUNT = $(if $(WEB_COVERAGE),$(WEB_COVERAGE_FLAGS))
# What is kept of the first ten tests in a browser that failed, each in a
# folder of its own there: a picture and the HTML of its pages, and with
# WEB_TRACE=1, given to make, as CI does of a part run again, Playwright's
# trace, which takes the tests about a fifth longer, see web/test/failed.js.
WEB_TRACE ?=
WEB_FAILED_DIR := $(BUILD_DIR)/web-failed
WEB_FAILED_MOUNT = -e WEB_FAILED=/failed -v "$(CURDIR)/$(WEB_FAILED_DIR):/failed:rw,z" \
	$(if $(WEB_TRACE),-e WEB_TRACE=1)
WEB_TOOL = $(call JS_TOOL,node,$(1),-e NODE_PATH=/tmp/js/node_modules -e DRAW_SWEEP -e WEB_PART -e WEB_SPLIT $(2),$(PLAYWRIGHT_IMAGE_CHECKED))
WEB_TESTS = $(if $(filter-out 1/%,$(WEB_PART)),,$(sort $(wildcard web/test/*.test.js))) \
	$(sort $(wildcard web/test/*.browser.js))

# In the container alone, the example's airfields lie over the day's list in
# the folder index.html starts: anybody may edit that, and a name changed
# there mustn't fail a test. The example's other points are made up, so the
# tests see them numbered, as a pilot does. That the page can read the day's
# own list gensite checks, and test-web, that a large airport has what the
# page needs of it.
WEB_TEST_AIRPORTS := $(BUILD_DIR)/test-airports.txt
WEB_TEST_MOUNT = -v "$(CURDIR)/$(WEB_TEST_AIRPORTS):/w/$(WEB_DIR)/$$(sed -nE \
	's|.* src="(app-[0-9a-f]+)/app\.js".*|\1|p' $(WEB_DIR)/index.html)/airports.txt:ro,z"

# The run would get the image too, but only once the page is built: with
# make -j, as in CI, this gets it meanwhile. What fails here the run says.
.PHONY: web-image
web-image:
	@$(CONTAINER_RUNTIME) image inspect $(PLAYWRIGHT_IMAGE_CHECKED) >/dev/null 2>&1 || \
		$(CONTAINER_RUNTIME) pull -q $(PLAYWRIGHT_IMAGE_CHECKED) || true

.PHONY: test-web
test-web: web web-image ## Build the planner's page and test it in Chromium, WebKit and Firefox (needs curl, and podman or CONTAINER_RUNTIME=docker)
	$(if $(filter %.browser.js,$(WEB_TESTS)),,$(error no tests of the page found in web/test))
	@awk -F '\t' '$$2 == "EDDF" && $$3 && $$4 > 50 && $$5 > 8 && $$6 > 300 && $$7 ~ /^[0-9]+[A-Z]? [0-9]+ / { ok = 1 } END { exit !ok }' $(WEB_AIRPORTS) || \
		{ echo "ERROR: $(WEB_AIRPORTS) lacks the name, the position, the elevation or the runways of EDDF" >&2; exit 1; }
	grep -E '^(airports|A|M)\b' $(WEB_EXAMPLE)/airports.txt > $(WEB_TEST_AIRPORTS)
	$(if $(WEB_COVERAGE),rm -rf $(WEB_COVERAGE_DIR) && mkdir -p $(WEB_COVERAGE_DIR))
	rm -rf $(WEB_FAILED_DIR) && mkdir -p $(WEB_FAILED_DIR)
	rm -rf $(WEB_TIMES_DIR) && mkdir -p $(WEB_TIMES_DIR)
	$(call WEB_TOOL,ro,$(WEB_TEST_MOUNT) $(WEB_COVERAGE_MOUNT) $(WEB_FAILED_MOUNT) $(WEB_TIMES_MOUNT)) \
		$(JS_TEST_FLAGS) web/test/run.js $(WEB_TESTS) || \
		{ echo "ERROR: $(WEB_FAILED_DIR) has what is kept of the tests in a browser that failed, if any did" >&2; exit 1; }
	$(if $(WEB_COVERAGE),$(if $(WEB_PART),,$(call WEB_TOOL,ro,$(WEB_COVERAGE_MOUNT)) web/test/coverage.js /cov /cov/lcov.info))

# The committed pictures of the page, docs/images/web, which docs/web.md
# shows, and web/social.png, which links to the page show: to be taken
# anew by hand before a release. WEB_PICTURE, a part of a name, has it take
# those alone, e.g. a new section's own: make web-pictures WEB_PICTURE=map.
WEB_PICTURE ?=
.PHONY: web-pictures
web-pictures: web ## Take the pictures of the planner's page anew, docs/images/web and web/social.png (needs curl, and podman or CONTAINER_RUNTIME=docker)
	$(call WEB_TOOL,rw) web/test/pictures.js $(WEB_PICTURE)

.PHONY: demo
demo: ## Fly the demo circle in a console (sends to this PC and the local networks, ports 49002 and 4000, GDL90)
	$(HOST_GO) run ./cmd/skydemon-connect -demo -console

# cmd/web is built for browsers alone, so it is linted for them, too.
.PHONY: lint
lint: $(filter $(BUILD_DIR)/%,$(GOLANGCI_LINT)) ## Run golangci-lint for the host, for Windows and, of cmd/web, for browsers
	@set -e; for target in $(LINT_TARGETS); do \
		goos=$${target%/*}; goarch=$${target#*/}; \
		echo "GOOS=$$goos GOARCH=$$goarch golangci-lint run"; \
		GOOS=$$goos GOARCH=$$goarch $(GOLANGCI_LINT) run ./...; \
	done
	GOOS=js GOARCH=wasm $(GOLANGCI_LINT) run ./cmd/web

# The golangci-lint make lint runs, downloaded, checked and unpacked
# unless given from outside, and its formatters' check of the checkout,
# e.g. for CI's Windows job: they reject CRLF, which .gitattributes keeps
# out of a Windows checkout. make lint there would only repeat what
# GOOS=windows make lint checks elsewhere.
.PHONY: golangci-lint
golangci-lint: $(filter $(BUILD_DIR)/%,$(GOLANGCI_LINT)) ## Check the pinned golangci-lint, and the Go code's formatting with it
	$(GOLANGCI_LINT) version
	$(GOLANGCI_LINT) fmt --diff ./...

# The Go code formatted by the pinned golangci-lint's formatters, as make
# golangci-lint checks it: gofmt of another Go may align it otherwise.
.PHONY: format-go
format-go: $(filter $(BUILD_DIR)/%,$(GOLANGCI_LINT)) ## Format the Go code with the pinned golangci-lint's formatters
	$(GOLANGCI_LINT) fmt ./...

# Windows releases are zips, see unpack.
$(BUILD_DIR)/golangci-lint-$(GOLANGCI_LINT_VERSION)$(EXE):
	@$(call need_checksum,GOLANGCI_LINT,make lint or make golangci-lint with GOLANGCI_LINT=golangci-lint)
	@mkdir -p $(BUILD_DIR)
	$(DOWNLOAD) -o $(BUILD_DIR)/golangci-lint.$(GOLANGCI_LINT_ARCHIVE) \
		https://github.com/golangci/golangci-lint/releases/download/v$(GOLANGCI_LINT_VERSION)/golangci-lint-$(GOLANGCI_LINT_VERSION)-$(HOST_OS)-$(HOST_ARCH).$(GOLANGCI_LINT_ARCHIVE)
	$(call verify_checksum,$(BUILD_DIR)/golangci-lint.$(GOLANGCI_LINT_ARCHIVE),GOLANGCI_LINT)
	$(call unpack,$(BUILD_DIR)/golangci-lint.$(GOLANGCI_LINT_ARCHIVE),golangci-lint-$(GOLANGCI_LINT_VERSION)-$(HOST_OS)-$(HOST_ARCH)/golangci-lint$(EXE))
	mv $(BUILD_DIR)/golangci-lint$(EXE) $@
	rm $(BUILD_DIR)/golangci-lint.$(GOLANGCI_LINT_ARCHIVE)

# Rootful Docker runs the image as root, which would leave the files of
# make format owned by root: it runs as the caller instead. Rootless
# Docker and Podman map root to the caller already, and Podman, also as
# docker, has no SecurityOptions to tell.
CONTAINER_USER = $$(o=$$($(CONTAINER_RUNTIME) info -f '{{json .SecurityOptions}}' 2>/dev/null) && \
	! printf '%s' "$$o" | grep -q rootless && printf -- '--user %s:%s -e HOME=/tmp' "$$(id -u)" "$$(id -g)")

# JS_TOOL runs tool $(1) of tools/js, or sh, in the node image, or image
# $(4), with the checkout mounted at /w, read-only unless $(2) is rw, and
# run's flags $(3), e.g. -i for stdin: npm ci installs the packages of
# tools/js/package-lock.json in the container, outside the checkout,
# without their install scripts, and puts their tools first on the PATH.
# Dependabot keeps the lock current, but for Playwright, see
# PLAYWRIGHT_IMAGE; to make it by hand, in tools/js (GNU date):
#   podman run --rm -v "$PWD":/w:z -w /w --entrypoint npm \
#     "$(awk '$1 == "FROM" { print $2; exit }' ../node/Containerfile)" \
#     install --package-lock-only --ignore-scripts \
#     --before="$(date -d '7 days ago' +%F)"
# --before leaves out what is newer than a week, also of the dependencies.
# Rootful podman or docker would leave the lock owned by root: add
# --user "$(id -u):$(id -g)" -e HOME=/tmp there.
JS_TOOL = $(CONTAINER_RUNTIME) run --rm $(3) -v "$(CURDIR)":/w:$(or $(2),ro),z -w /w $(CONTAINER_USER) \
	-e NPM_CONFIG_UPDATE_NOTIFIER=false --entrypoint sh $(or $(strip $(4)),$(NODE_IMAGE_CHECKED)) -c \
	'mkdir /tmp/js && cp tools/js/package.json tools/js/package-lock.json /tmp/js && \
	npm ci --prefix /tmp/js --ignore-scripts --no-audit --no-fund --loglevel=error && \
	PATH="/tmp/js/node_modules/.bin:$$PATH" exec "$$0" "$$@"' $(1)

# Only the files git tracks, less any deleted since: Prettier reads no
# global gitignore, so it would also check what local tools leave in the
# checkout. Without git, nothing would be checked: that fails. Those in
# .prettierignore, the fragments of the plugin's scripts, are left out:
# the scripts made of them are checked instead.
# Usage: $(call prettier_files,ro|rw) --check|--write
prettier_files = git rev-parse --git-dir >/dev/null && git ls-files -z | \
	xargs -0 $(call JS_TOOL,prettier,$(1)) $(PRETTIER_FLAGS)
PRETTIER_FLAGS = --ignore-unknown --no-error-on-unmatched-pattern
ESLINT_ARGS = --max-warnings 0 eslint.config.mjs internal/plugin/package internal/plugin/jstest \
	internal/plugin/simtest internal/plugin/screenshots internal/efbwindow/page web cmd/web \
	tools/js
# The test of eslint.config.mjs' rules against the installed ESLint's.
ESLINT_TEST = NODE_PATH=/tmp/js/node_modules node --test tools/js/recommended.test.mjs
TSC_ARGS = -p internal/plugin/typecheck/tsconfig.json
TSC_WEB_ARGS = -p web/tsconfig.json

.PHONY: verify-format
verify-format: ## Verify the Markdown, YAML, JSON and JavaScript are formatted (needs podman or CONTAINER_RUNTIME=docker)
	$(call prettier_files,ro) --check

.PHONY: format
format: ## Format the Markdown, YAML, JSON and JavaScript with Prettier (needs podman or CONTAINER_RUNTIME=docker)
	$(HOST_GO) generate ./internal/plugin
	$(call prettier_files,rw) --write
	$(HOST_GO) run ./internal/plugin/genscripts -dir internal/plugin -split

# ESLint follows eslint.config.mjs, which imports nothing, but whose rules
# are held against those ESLint recommends, see ESLINT_TEST.
.PHONY: lint-js
lint-js: ## Check the plugin's JavaScript, its tests, its simulated flights, the screenshots' scripts and the planner's page with ESLint (needs podman or CONTAINER_RUNTIME=docker)
	$(call JS_TOOL,sh) -c 'eslint $(ESLINT_ARGS); e=$$?; $(ESLINT_TEST); r=$$?; [ "$$e$$r" = 00 ]'

# tsc checks the plugin's scripts against the typings of the MSFS SDK's
# packages that tools/js pins, see internal/plugin/typecheck: their calls
# into the avionics framework, e.g. of a member renamed or with arguments
# of the wrong kind. Its tsconfig.json finds the packages where JS_TOOL
# installs them, /tmp/js. It checks the scripts of the planner's page too,
# against web/planner.d.ts, what Go's part of the page takes and gives.
.PHONY: typecheck-js
typecheck-js: ## Check the plugin's scripts against the MSFS SDK's typings, and the planner's page, with tsc (needs podman or CONTAINER_RUNTIME=docker)
	$(call JS_TOOL,sh) -c 'tsc $(TSC_ARGS); t=$$?; tsc $(TSC_WEB_ARGS); w=$$?; [ "$$t$$w" = 00 ]'

# verify-format, lint-js and typecheck-js in one container, which installs
# tools/js once, as CI's format job runs them: each runs, also after one
# that failed, and any failure fails it. Prettier takes the files git
# tracks on its stdin, as the image has no git.
.PHONY: verify-js
verify-js: ## Run verify-format, lint-js and typecheck-js in one container (needs podman or CONTAINER_RUNTIME=docker)
	git rev-parse --git-dir >/dev/null && git ls-files -z | $(call JS_TOOL,sh,ro,-i) -c \
		'xargs -0 prettier $(PRETTIER_FLAGS) --check; p=$$?; eslint $(ESLINT_ARGS); e=$$?; \
		$(ESLINT_TEST); r=$$?; tsc $(TSC_ARGS); t=$$?; tsc $(TSC_WEB_ARGS); w=$$?; \
		[ "$$p$$e$$r$$t$$w" = 00000 ]'

# The screenshots of the EFB app's page in docs/images/efb, which the docs
# show: internal/plugin/screenshots/render.js renders each state of its
# states.js at each of its widths, of the app's script of the package,
# with made-up data, in the Chromium of Playwright's image, with Inter of
# its fonts/ for all text. The image's linux/amd64 build, also on another
# CPU, e.g. emulated on an arm64 Mac, so that each render is of the same
# Chromium, which gives the same pixels on every machine. node finds
# Playwright and oxipng, of tools/js, by NODE_PATH. make screenshots
# writes only the images whose pixels changed, optimised by oxipng; make
# screenshots-check fails unless each is the committed one, pixel for
# pixel, with each that differs, and an image of where, in
# build/screenshots, as CI's screenshots job does.
SCREENSHOTS_DIR = docs/images/efb
SCREENSHOTS_PLATFORM = linux/amd64
SCREENSHOTS = $(call JS_TOOL,node,rw,--platform $(SCREENSHOTS_PLATFORM) \
	-e NODE_PATH=/tmp/js/node_modules -e PLAYWRIGHT_IMAGE=$(PLAYWRIGHT_IMAGE_CHECKED), \
	$(PLAYWRIGHT_IMAGE_CHECKED)) internal/plugin/screenshots/render.js

.PHONY: screenshots
screenshots: ## Render the EFB app's screenshots anew into docs/images/efb (needs podman or CONTAINER_RUNTIME=docker)
	$(SCREENSHOTS) $(SCREENSHOTS_DIR)

.PHONY: screenshots-check
screenshots-check: ## Check docs/images/efb against a new rendering, differences in build/screenshots (needs podman or CONTAINER_RUNTIME=docker)
	rm -rf $(BUILD_DIR)/screenshots
	@mkdir -p $(BUILD_DIR)/screenshots
	$(SCREENSHOTS) --check $(SCREENSHOTS_DIR) $(BUILD_DIR)/screenshots

# govulncheck loads the packages with the go on the PATH, which may be
# older than go.mod's toolchain: the toolchain's own comes first. Git
# Bash's PATH takes Unix paths, which cygpath makes of Go's C:\....
GOROOT_BIN = $$(d="$$($(GO) env GOROOT)" && { command -v cygpath >/dev/null && cygpath -u "$$d" || echo "$$d"; })/bin

# actionlint isn't checked: it runs in CI only and never ships.
.PHONY: govulncheck
govulncheck: $(BUILD_DIR)/govulncheck$(EXE) $(BUILD_DIR)/go-winres$(EXE) ## Check the release build and its tools for known vulnerabilities
	PATH="$(GOROOT_BIN):$$PATH" GOOS=windows GOARCH=amd64 $(BUILD_DIR)/govulncheck$(EXE) ./...
	$(BUILD_DIR)/govulncheck$(EXE) -mode=binary $(BUILD_DIR)/go-winres$(EXE)

# Built for the host: go tool would build it for GOOS=windows.
$(BUILD_DIR)/govulncheck$(EXE): tools/go.mod tools/go.sum
	@mkdir -p $(BUILD_DIR)
	cd tools && $(HOST_GO) build -o $(abspath $(BUILD_DIR))/govulncheck$(EXE) golang.org/x/vuln/cmd/govulncheck

# The workflows, and their run steps with the pinned shellcheck, and the
# scripts in tools/ci they run.
.PHONY: actionlint
actionlint: $(BUILD_DIR)/actionlint$(EXE) $(filter $(BUILD_DIR)/%,$(SHELLCHECK)) ## Check the GitHub workflows with actionlint and shellcheck, and tools/ci's scripts with shellcheck
	$(BUILD_DIR)/actionlint$(EXE) -shellcheck "$(SHELLCHECK)"
	"$(SHELLCHECK)" tools/ci/*.sh

# The archives name the OS and the architecture as uname does, but
# Windows', a zip of its amd64 exe alone, which has neither.
SHELLCHECK_PLATFORM := $(if $(filter windows,$(HOST_OS)),,$(HOST_OS).$(if $(filter arm64,$(HOST_ARCH)),aarch64,x86_64).)
$(BUILD_DIR)/shellcheck-$(SHELLCHECK_VERSION)$(EXE):
	@$(call need_checksum,SHELLCHECK,make actionlint SHELLCHECK=shellcheck)
	@mkdir -p $(BUILD_DIR)
	$(DOWNLOAD) -o $(BUILD_DIR)/shellcheck.$(SHELLCHECK_ARCHIVE) \
		https://github.com/koalaman/shellcheck/releases/download/v$(SHELLCHECK_VERSION)/shellcheck-v$(SHELLCHECK_VERSION).$(SHELLCHECK_PLATFORM)$(SHELLCHECK_ARCHIVE)
	$(call verify_checksum,$(BUILD_DIR)/shellcheck.$(SHELLCHECK_ARCHIVE),SHELLCHECK)
	$(call unpack,$(BUILD_DIR)/shellcheck.$(SHELLCHECK_ARCHIVE),$(if $(filter windows,$(HOST_OS)),shellcheck.exe,shellcheck-v$(SHELLCHECK_VERSION)/shellcheck))
	mv $(BUILD_DIR)/shellcheck$(EXE) $@
	rm $(BUILD_DIR)/shellcheck.$(SHELLCHECK_ARCHIVE)

.PHONY: typos
typos: $(filter $(BUILD_DIR)/%,$(TYPOS)) ## Check the spelling with typos, as _typos.toml sets it up
	"$(TYPOS)"

# The archives name the platform as Rust does.
TYPOS_PLATFORM := $(if $(filter arm64,$(HOST_ARCH)),aarch64,x86_64)-$(if $(filter windows,$(HOST_OS)),pc-windows-msvc,$(if $(filter darwin,$(HOST_OS)),apple-darwin,unknown-linux-musl))
$(BUILD_DIR)/typos-$(TYPOS_VERSION)$(EXE):
	@$(call need_checksum,TYPOS,make typos TYPOS=typos)
	@mkdir -p $(BUILD_DIR)
	$(DOWNLOAD) -o $(BUILD_DIR)/typos.$(TYPOS_ARCHIVE) \
		https://github.com/crate-ci/typos/releases/download/v$(TYPOS_VERSION)/typos-v$(TYPOS_VERSION)-$(TYPOS_PLATFORM).$(TYPOS_ARCHIVE)
	$(call verify_checksum,$(BUILD_DIR)/typos.$(TYPOS_ARCHIVE),TYPOS)
	$(call unpack,$(BUILD_DIR)/typos.$(TYPOS_ARCHIVE),$(if $(filter windows,$(HOST_OS)),typos.exe,./typos))
	mv $(BUILD_DIR)/typos$(EXE) $@
	rm $(BUILD_DIR)/typos.$(TYPOS_ARCHIVE)

# zizmor of the version ci.yml's zizmor job pins, in its image, pinned
# by the digest of its index in tools/zizmor/Containerfile, as node's
# and Playwright's are: a tag can be moved, a digest can't. The action
# installs that version from a wheel its own lock pins by its hashes.
# Bump the image with ci.yml's version, by hand: its tag and digest are
# those of docker buildx imagetools inspect
# ghcr.io/zizmorcore/zizmor:<version>. make zizmor fails while the two
# differ. Offline, unless GH_TOKEN is set, as its online audits, e.g. of
# actions with known vulnerabilities, ask GitHub.
ZIZMOR_VERSION = $(shell sed -nE '/zizmor-action@/,/version:/ s/^ +version: ([0-9.]+)$$/\1/p' .github/workflows/ci.yml)
ZIZMOR_IMAGE := $(call from_line,tools/zizmor/Containerfile)
ZIZMOR_IMAGE_CHECKED = $(or \
	$(filter ghcr.io/zizmorcore/zizmor:$(or $(ZIZMOR_VERSION),$(error no zizmor version in .github/workflows/ci.yml))@sha256:%,$(ZIZMOR_IMAGE)), \
	$(error the FROM line of tools/zizmor/Containerfile, $(or $(ZIZMOR_IMAGE),none), isn't ghcr.io/zizmorcore/zizmor:$(ZIZMOR_VERSION)@sha256:<digest>, of ci.yml's version))
.PHONY: zizmor
zizmor: ## Audit the GitHub workflows and Dependabot's config with zizmor (needs podman or CONTAINER_RUNTIME=docker)
	$(CONTAINER_RUNTIME) run --rm -v "$(CURDIR)":/w:z,ro -w /w \
		$(if $(GH_TOKEN),-e GH_TOKEN,--network none) \
		$(ZIZMOR_IMAGE_CHECKED) \
		$(if $(GH_TOKEN),,--offline) .

$(BUILD_DIR)/actionlint$(EXE): tools/go.mod tools/go.sum
	@mkdir -p $(BUILD_DIR)
	cd tools && $(HOST_GO) build -o $(abspath $(BUILD_DIR))/actionlint$(EXE) github.com/rhysd/actionlint/cmd/actionlint

# CI's actions/setup-go exports GOTOOLCHAIN=local, which overrides the
# Makefile's: the go it installed is checked to be go.mod's toolchain.
.PHONY: verify-tidy
verify-tidy: ## Verify go.mod and tools/go.mod are tidy and pin the same Go, which go is
	$(GO) mod tidy -diff
	cd tools && $(GO) mod tidy -diff
	@[ "$$(grep -E '^(go|toolchain) ' go.mod)" = "$$(grep -E '^(go|toolchain) ' tools/go.mod)" ] || \
		{ echo "ERROR: go.mod and tools/go.mod pin different Go versions" >&2; exit 1; }
	@want="$$(sed -n 's/^toolchain //p' go.mod)" && got="$$($(GO) env GOVERSION)" && \
		[ "$$got" = "$$want" ] || \
		{ echo "ERROR: go is $$got, not go.mod's toolchain $$want (GOTOOLCHAIN=$$GOTOOLCHAIN)" >&2; exit 1; }

.PHONY: clean
clean: ## Remove build output
	rm -rf $(BUILD_DIR) $(SYSO)
