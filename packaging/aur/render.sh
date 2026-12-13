#!/usr/bin/env bash
# Writes PKGBUILD and .SRCINFO for one release into an AUR checkout.
# Usage: render.sh VERSION X64_SHA256 ARM64_SHA256 LICENSE_SHA256 OUTPUT_DIR
set -euo pipefail
version=$1 x64=$2 arm64=$3 license=$4 out=$5
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
template=$(sed -n 's/^pkgver=//p' "$here/PKGBUILD")

for sum in "$x64" "$arm64" "$license"; do
  [[ $sum =~ ^[0-9a-f]{64}$ ]] || { echo "Not a SHA-256: $sum" >&2; exit 1; }
done
[[ $version =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "Not a version: $version" >&2; exit 1; }

sed -e "s/^pkgver=.*/pkgver=$version/" \
  -e "s/^pkgrel=.*/pkgrel=1/" \
  -e "s/^sha256sums=.*/sha256sums=('$license')/" \
  -e "s/^sha256sums_x86_64=.*/sha256sums_x86_64=('$x64')/" \
  -e "s/^sha256sums_aarch64=.*/sha256sums_aarch64=('$arm64')/" \
  -e '/^# The first release with an arm64 AppImage/d' \
  "$here/PKGBUILD" >"$out/PKGBUILD"

sed -e "s/${template//./\\.}/$version/g" \
  -e "s/^\tpkgrel = .*/\tpkgrel = 1/" \
  -e "s/^\tsha256sums = .*/\tsha256sums = $license/" \
  -e "s/^\tsha256sums_x86_64 = .*/\tsha256sums_x86_64 = $x64/" \
  -e "s/^\tsha256sums_aarch64 = .*/\tsha256sums_aarch64 = $arm64/" \
  "$here/.SRCINFO" >"$out/.SRCINFO"
