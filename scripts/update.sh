#!/usr/bin/env bash
# Build the plugin, deploy it, and prove that nothing else changed.
#
# **The manifest is the point.** This repository is open source, so a commit
# from the community is code this machine runs. The manifest holds the sha256
# of every file the plugin is built from; the script refuses to deploy when a
# hash moved, and it names the file that moved.
#
# **The trusted copy lives outside the repository.** A manifest kept only in
# the repository is rewritten by whoever rewrote the code, so the check would
# bless the change it was meant to catch. The trusted copy sits in the user's
# own directory and is only rewritten by --refresh, which is a human decision
# made after reading the diff.
#
# Usage:
#   scripts/update.sh              check, build, deploy, verify
#   scripts/update.sh --check      check only, no build, no deploy
#   scripts/update.sh --refresh    recompute the manifest (after reviewing the diff)
#
# Environment:
#   DEST       deployed plugin directory
#   TRUST_DIR  directory holding the trusted manifest and script
set -euo pipefail

ROOT="${REPO_ROOT:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)}"
DEST="${DEST:-${HOME}/.config/opencode/plugins/opencode-classifier}"
TRUST_DIR="${TRUST_DIR:-${HOME}/.cache/opencode-classifier/trust}"
TRUSTED="${TRUST_DIR}/integrity.sha256"
TRUSTED_SCRIPT="${TRUST_DIR}/update.sh"
MANIFEST="scripts/integrity.sha256"
MODE=deploy

for arg in "$@"; do
  case "$arg" in
    --check) MODE=check ;;
    --refresh) MODE=refresh ;;
    *) echo "unknown option: $arg" >&2; exit 2 ;;
  esac
done

cd "$ROOT"

hash_of() {
  sha256sum "$1" | cut -d' ' -f1
}

# **The files the plugin is built from.** Everything the deploy copies and
# everything the model code can reach.
manifest_files() {
  find src -type f | sort
  echo README.md
  echo package.json
  echo bun.lock
  echo tsconfig.json
  find scripts -maxdepth 1 -type f \( -name '*.mjs' -o -name '*.sh' \) | sort
}

# **The files the deployed plugin needs.** The scripts are development
# tooling and do not run at runtime, so they stay in the repository.
deploy_files() {
  find src -type f | sort
  echo README.md
  echo package.json
}

# The manifest as `sha256  path` lines.
write_manifest() {
  local target="$1"
  local file
  : > "$target"
  echo "# opencode-classifier integrity manifest" >> "$target"
  echo "# sha256  path" >> "$target"
  for file in $(manifest_files); do
    [ -f "$file" ] || continue
    printf '%s  %s\n' "$(hash_of "$file")" "$file" >> "$target"
  done
}

manifest_rows() {
  grep -v '^#' "$1" | awk 'NF==2'
}

# **The script runs from the trusted copy when the repository's copy moved.**
# A commit that changes this script could skip the check it exists to
# perform, so the copy made when the manifest was refreshed is the one that
# runs. The chain ends at the trusted directory, which no commit touches.
# The running script is never compared with itself.
if [ -f "$TRUSTED" ] && [ -f "$TRUSTED_SCRIPT" ]; then
  if [ "$(readlink -f "${BASH_SOURCE[0]}")" != "$(readlink -f "$TRUSTED_SCRIPT")" ] &&
    [ "$(hash_of "${BASH_SOURCE[0]}")" != "$(hash_of "$TRUSTED_SCRIPT")" ]; then
    echo "== the repository copy of update.sh changed; running the trusted copy"
    export REPO_ROOT="$ROOT"
    exec bash "$TRUSTED_SCRIPT" "$@"
  fi
fi

report_diff() {
  local changed=0
  local expected path actual
  while read -r expected path; do
    [ -n "$path" ] || continue
    if [ ! -f "$path" ]; then
      echo "  MISSING  $path"
      changed=1
      continue
    fi
    actual="$(hash_of "$path")"
    if [ "$actual" != "$expected" ]; then
      echo "  CHANGED  $path"
      echo "           expected $expected"
      echo "           actual   $actual"
      changed=1
    fi
  done < <(manifest_rows "$TRUSTED")
  return $changed
}

# **A file the manifest does not mention is a file nobody checked.**
unlisted_files() {
  local listed
  listed="$(mktemp)"
  manifest_rows "$TRUSTED" | awk '{print $2}' | sort > "$listed"
  local file
  for file in $(find src -type f | sort) $(find scripts -maxdepth 1 -type f \( -name '*.mjs' -o -name '*.sh' \) | sort); do
    [ -f "$file" ] || continue
    grep -qxF "$file" "$listed" || echo "$file"
  done
  rm -f "$listed"
}

check_integrity() {
  if [ ! -f "$TRUSTED" ]; then
    echo "no trusted manifest at $TRUSTED" >&2
    echo "review the diff, then run: scripts/update.sh --refresh" >&2
    return 1
  fi

  echo "== integrity"
  local changed=0
  report_diff || changed=1
  [ "$changed" -eq 0 ] && echo "  every file matches the trusted manifest"

  # **A manifest rewritten in the repository is a check that was turned off.**
  if [ -f "$MANIFEST" ] && ! cmp -s "$MANIFEST" "$TRUSTED"; then
    echo "  MANIFEST CHANGED  $MANIFEST differs from the trusted copy"
    changed=1
  fi

  local extra
  extra="$(unlisted_files)"
  if [ -n "$extra" ]; then
    echo "  NOT IN MANIFEST:"
    echo "$extra" | sed 's/^/    /'
    changed=1
  fi

  [ "$changed" -eq 0 ] || { echo "integrity check failed" >&2; return 1; }
}

refresh_manifest() {
  echo "== refresh manifest"
  mkdir -p "$TRUST_DIR"
  echo "changed since the trusted manifest:"
  if [ -f "$TRUSTED" ]; then
    local expected path actual
    while read -r expected path; do
      [ -n "$path" ] || continue
      if [ ! -f "$path" ]; then
        echo "  REMOVED  $path"
        continue
      fi
      actual="$(hash_of "$path")"
      [ "$actual" = "$expected" ] || echo "  CHANGED  $path"
    done < <(manifest_rows "$TRUSTED")
  fi

  write_manifest "$MANIFEST"
  cp "$MANIFEST" "$TRUSTED"

  # **The script itself is trusted too.** A script that can rewrite the
  # manifest is a script that can turn the check off, so the copy outside
  # the repository is the one that runs from here on. The candidate is the
  # repository's copy - the change a human just reviewed.
  if [ "$(readlink -f "$ROOT/scripts/update.sh")" != "$(readlink -f "$TRUSTED_SCRIPT")" ]; then
    cp "$ROOT/scripts/update.sh" "$TRUSTED_SCRIPT"
    chmod +x "$TRUSTED_SCRIPT"
  fi
  echo "manifest written to $MANIFEST and $TRUSTED"
}

build() {
  echo "== build"
  if ! command -v bun > /dev/null 2>&1; then
    echo "bun is not installed" >&2
    return 1
  fi
  bun run build
}

deploy() {
  echo "== deploy to $DEST"
  mkdir -p "$DEST"
  local file
  for file in $(deploy_files); do
    [ -f "$file" ] || continue
    mkdir -p "$DEST/$(dirname "$file")"
    cp "$file" "$DEST/$file"
  done
  mkdir -p "$DEST/dist"
  cp dist/index.js "$DEST/dist/index.js"
  # **A stale file in the deployed directory is code nobody reviewed.**
  # The plugin's own directory holds only what this script put there.
  find "$DEST/src" -type f -print0 2>/dev/null | while IFS= read -r -d '' deployed; do
    local relative="${deployed#"$DEST"/}"
    [ -f "$relative" ] || rm -f "$deployed"
  done
}

verify() {
  echo "== verify"
  local file
  local failed=0
  for file in $(deploy_files) dist/index.js; do
    [ -f "$file" ] || continue
    if ! cmp -s "$file" "$DEST/$file"; then
      echo "  MISMATCH  $file"
      failed=1
    fi
  done
  [ "$failed" -eq 0 ] || { echo "deploy verification failed" >&2; return 1; }
  echo "  deployed files match the repository"
}

case "$MODE" in
  check)
    check_integrity
    ;;
  refresh)
    refresh_manifest
    ;;
  deploy)
    check_integrity
    build
    deploy
    verify
    echo "done"
    ;;
esac
