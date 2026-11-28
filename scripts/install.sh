#!/bin/sh
# Installs the learn CLI from GitHub Releases.
#
#   curl -fsSL https://raw.githubusercontent.com/loselen/learn-anything/main/scripts/install.sh | sh
#
# Environment:
#   LEARN_REPO           GitHub owner/repo to download from
#   LEARN_VERSION        release tag to install (default: latest release)
#   LEARN_INSTALL_DIR    install directory (default: $HOME/.local/bin)
#   LEARN_DOWNLOAD_BASE  testing: read binaries and SHA256SUMS from this base
#                        (a URL, a file:// URL, or a local directory) instead of GitHub
set -eu

LEARN_REPO="${LEARN_REPO:-loselen/learn-anything}"

die() {
  echo "learn install: $*" >&2
  exit 1
}

case "$(uname -s)" in
  Linux) os=linux ;;
  Darwin) os=darwin ;;
  MINGW* | MSYS* | CYGWIN* | Windows_NT)
    die "Windows is not supported by this script. Download learn-windows-x64.exe from https://github.com/${LEARN_REPO}/releases and put it on your PATH."
    ;;
  *) die "unsupported operating system: $(uname -s)" ;;
esac

case "$(uname -m)" in
  x86_64 | amd64) arch=x64 ;;
  arm64 | aarch64) arch=arm64 ;;
  *) die "unsupported architecture: $(uname -m)" ;;
esac

# Apple Silicon running a shell under Rosetta reports x86_64; prefer the native binary.
if [ "$os" = darwin ] && [ "$arch" = x64 ] && [ "$(sysctl -n sysctl.proc_translated 2>/dev/null || echo 0)" = 1 ]; then
  arch=arm64
fi

asset="learn-${os}-${arch}"

if [ -n "${LEARN_DOWNLOAD_BASE:-}" ]; then
  base="${LEARN_DOWNLOAD_BASE%/}"
elif [ -n "${LEARN_VERSION:-}" ]; then
  base="https://github.com/${LEARN_REPO}/releases/download/${LEARN_VERSION}"
else
  base="https://github.com/${LEARN_REPO}/releases/latest/download"
fi

# fetch <name> <dest>: copy <base>/<name> to <dest>.
fetch() {
  case "$base" in
    file://*) cp "${base#file://}/$1" "$2" 2>/dev/null || return 1 ;;
    http://* | https://*)
      if command -v curl >/dev/null 2>&1; then
        curl -fsSL "$base/$1" -o "$2" || return 1
      elif command -v wget >/dev/null 2>&1; then
        wget -q "$base/$1" -O "$2" || return 1
      else
        die "neither curl nor wget is installed"
      fi
      ;;
    *) cp "$base/$1" "$2" 2>/dev/null || return 1 ;;
  esac
}

sha256() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | cut -d ' ' -f 1
  elif command -v shasum >/dev/null 2>&1; then
    shasum -a 256 "$1" | cut -d ' ' -f 1
  else
    die "neither sha256sum nor shasum is installed; cannot verify the download"
  fi
}

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT INT TERM

echo "Downloading $asset from $base"
fetch "$asset" "$tmp/$asset" || die "could not download $base/$asset (check LEARN_VERSION and your network)"
fetch SHA256SUMS "$tmp/SHA256SUMS" || die "could not download $base/SHA256SUMS"

expected="$(awk -v f="$asset" '$2 == f { print $1 }' "$tmp/SHA256SUMS")"
[ -n "$expected" ] || die "SHA256SUMS has no entry for $asset"
actual="$(sha256 "$tmp/$asset")"
[ "$expected" = "$actual" ] || die "checksum mismatch for $asset (expected $expected, got $actual)"

install_dir="${LEARN_INSTALL_DIR:-$HOME/.local/bin}"
mkdir -p "$install_dir" || die "could not create $install_dir"
mv "$tmp/$asset" "$install_dir/learn" || die "could not write $install_dir/learn"
chmod +x "$install_dir/learn"

echo "Installed learn $("$install_dir/learn" --version) to $install_dir/learn"

case ":$PATH:" in
  *":$install_dir:"*) ;;
  *)
    echo
    echo "$install_dir is not on your PATH. Add it, e.g. in your shell profile:"
    echo "  export PATH=\"$install_dir:\$PATH\""
    ;;
esac
