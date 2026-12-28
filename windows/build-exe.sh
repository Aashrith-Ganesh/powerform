#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
DOTNET="${DOTNET_BIN:-$(command -v dotnet || echo /Users/aashrith/.dotnet/dotnet)}"

"$DOTNET" publish "$REPO_ROOT/windows/Powerform.csproj" \
  -c Release \
  -r win-x64 \
  --self-contained true \
  -p:PublishSingleFile=true \
  -p:IncludeNativeLibrariesForSelfExtract=true \
  -o "$REPO_ROOT/windows/dist"

cp "$REPO_ROOT/windows/dist/Powerform.exe" "$REPO_ROOT/Powerform.exe"
ls -lh "$REPO_ROOT/Powerform.exe"
file "$REPO_ROOT/Powerform.exe"
