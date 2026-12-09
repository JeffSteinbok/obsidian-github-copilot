#!/usr/bin/env bash
set -euo pipefail

ref=${1:?Git ref required}
destination=${2:?Absolute output directory required}
manifest=${3:-manifest.json}

source_dir=$(mktemp -d)
trap 'rm -rf "$source_dir"' EXIT
git archive "$ref" | tar -xf - -C "$source_dir"
mkdir -p "$destination"
(
  cd "$source_dir"
  npm ci
  npm run build
  cp main.js styles.css "$destination/"
  cp "$manifest" "$destination/manifest.json"
)
