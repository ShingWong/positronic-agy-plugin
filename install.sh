#!/usr/bin/env bash
# =====================================================================
# Project Positronic — Polytemporal Cognitive Engram Memory Substrate
# Copyright (C) 2026 Shing Wong. All Rights Reserved.
# =====================================================================
# This program is DUAL-LICENSED. You may redistribute and/or modify it
# under the terms of the GNU Affero General Public License as published by the
# Free Software Foundation, either version 3 of the License, or (at your
# option) any later version.
#
# Alternatively, commercial entities, multi-tenant instances, and Managed
# Service Providers (MSPs) may utilize this program under a separate,
# proprietary Commercial License Waiver issued directly by the copyright
# holder, completely exempt from the network-use copyleft restrictions of
# the AGPLv3 Section 13.
#
# This program is distributed in the hope that it will be useful, but
# WITHOUT ANY WARRANTY; without even the implied warranty of
# MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the GNU
# Affero General Public License for more details.
#
# You should have received a copy of the GNU Affero General Public License
# along with this program. If not, see <https://gnu.org>.
# =====================================================================
#
# One-line installer for the Positronic Google Antigravity (AGY) plugin.
#
# Usage:
#   curl -fsSL https://raw.githubusercontent.com/ShingWong/positronic-agy-plugin/main/install.sh | bash
#   curl -fsSL https://raw.githubusercontent.com/ShingWong/positronic-agy-plugin/main/install.sh | bash -s -- --project
#   POSITRONIC_PLUGIN_ROOT="$PWD" bash install.sh --global
#
# Idempotent and non-interactive: safe to run repeatedly.
set -euo pipefail

PLUGIN_REPO="${POSITRONIC_AGY_REPO:-https://github.com/ShingWong/positronic-agy-plugin.git}"
PLUGIN_BRANCH="${POSITRONIC_AGY_BRANCH:-main}"
PAI_URL="${POSITRONIC_PAI_URL:-git+https://github.com/ShingWong/positronic-agent-interface.git}"
INSTALL_ROOT="${POSITRONIC_HOME:-$HOME/.local/share/positronic}"
PLUGIN_DIR="${POSITRONIC_PLUGIN_ROOT:-$INSTALL_ROOT/positronic-agy-plugin}"

MODE="global"
for arg in "$@"; do
  case "$arg" in
    --global) MODE="global" ;;
    --project) MODE="project" ;;
    --help|-h)
      cat <<'HELP'
Usage: install.sh [--global|--project]
  --global   Link plugin into ~/.gemini/config/plugins/positronic (default)
  --project  Link plugin into ./.agents/plugins/positronic
Environment overrides:
  POSITRONIC_PLUGIN_ROOT  Use an existing local plugin checkout instead of cloning
  POSITRONIC_HOME         Base install directory (default: ~/.local/share/positronic)
  POSITRONIC_PYTHON       Explicit Python executable for positronic_ai
HELP
      exit 0
      ;;
    *)
      echo "positronic: unknown option: $arg (use --help)" >&2
      exit 1
      ;;
  esac
done

have() { command -v "$1" >/dev/null 2>&1; }
log() { printf '[positronic] %s\n' "$*"; }
warn() { printf '[positronic] warning: %s\n' "$*" >&2; }
die() { printf '[positronic] error: %s\n' "$*" >&2; exit 1; }

have node || die "node not found (need >= 18)"
have npm || die "npm not found"

resolve_python() {
  if [ -n "${POSITRONIC_PYTHON:-}" ]; then
    printf '%s\n' "$POSITRONIC_PYTHON"
    return
  fi
  if [ -x "$INSTALL_ROOT/venv/bin/python3" ]; then
    printf '%s\n' "$INSTALL_ROOT/venv/bin/python3"
    return
  fi
  printf 'python3\n'
}

PYTHON_BIN="$(resolve_python)"

# Step 1: Fetch or update plugin source unless POSITRONIC_PLUGIN_ROOT is supplied.
if [ -z "${POSITRONIC_PLUGIN_ROOT:-}" ]; then
  have git || die "git not found"
  mkdir -p "$INSTALL_ROOT"
  if [ -d "$PLUGIN_DIR/.git" ]; then
    log "Updating plugin checkout at $PLUGIN_DIR ($PLUGIN_BRANCH)..."
    git -C "$PLUGIN_DIR" fetch origin "$PLUGIN_BRANCH" --depth 1 2>&1 | tail -n 5 || true
    git -C "$PLUGIN_DIR" checkout "$PLUGIN_BRANCH" 2>&1 | tail -n 5 \
      || git -C "$PLUGIN_DIR" checkout -B "$PLUGIN_BRANCH" "origin/$PLUGIN_BRANCH" 2>&1 | tail -n 5 \
      || true
    git -C "$PLUGIN_DIR" pull --ff-only 2>&1 | tail -n 5 || warn "git pull failed; keeping existing checkout"
  else
    log "Cloning positronic-agy-plugin ($PLUGIN_BRANCH) into $PLUGIN_DIR..."
    rm -rf "$PLUGIN_DIR"
    git clone --depth 1 --branch "$PLUGIN_BRANCH" "$PLUGIN_REPO" "$PLUGIN_DIR" 2>&1 | tail -n 5
  fi
fi

# Real-path guard: never report silent success if the bundle is incomplete.
[ -f "$PLUGIN_DIR/plugin.json" ] || die "missing $PLUGIN_DIR/plugin.json"
[ -f "$PLUGIN_DIR/hooks.json" ] || die "missing $PLUGIN_DIR/hooks.json"

# Step 2: Build TypeScript hook handlers and CLI wrapper.
log "Building plugin in $PLUGIN_DIR..."
(
  cd "$PLUGIN_DIR"
  if [ -f package-lock.json ]; then
    npm ci --silent 2>&1 | tail -n 5 || npm install --silent 2>&1 | tail -n 10
  else
    npm install --silent 2>&1 | tail -n 10
  fi
  npm run build 2>&1 | tail -n 10
)

# Step 3: Best-effort install/verify positronic-agent-interface (PAI).
if ! "$PYTHON_BIN" -m positronic_ai info --json >/dev/null 2>&1; then
  log "Installing positronic-agent-interface via $PYTHON_BIN (best-effort)..."
  "$PYTHON_BIN" -m pip install -q "$PAI_URL" 2>/dev/null \
    || "$PYTHON_BIN" -m pip install -q --user "$PAI_URL" 2>/dev/null \
    || "$PYTHON_BIN" -m pip install -q --break-system-packages "$PAI_URL" 2>/dev/null \
    || warn "could not auto-install positronic-agent-interface; install it manually with pip"
fi

# Step 4: Link plugin into AGY plugin discovery directory.
if [ "$MODE" = "global" ]; then
  TARGET_PARENT="$HOME/.gemini/config/plugins"
else
  TARGET_PARENT="$PWD/.agents/plugins"
fi
TARGET_LINK="$TARGET_PARENT/positronic"

mkdir -p "$TARGET_PARENT"
if [ -e "$TARGET_LINK" ] && [ ! -L "$TARGET_LINK" ]; then
  die "$TARGET_LINK exists and is not a symlink; move or remove it before reinstalling"
fi
ln -sfn "$PLUGIN_DIR" "$TARGET_LINK"
log "Linked plugin -> $TARGET_LINK"

# Step 5: Verify CLI and AGY plugin manifest.
if node "$PLUGIN_DIR/dist/cli.js" info --json >/dev/null 2>&1; then
  log "PAI verified via dist/cli.js"
else
  warn "dist/cli.js info --json failed (ensure positronic_ai is installed for $PYTHON_BIN)"
fi

if have agy; then
  if agy plugin validate "$TARGET_LINK" >/dev/null 2>&1; then
    log "agy plugin validate passed for $TARGET_LINK"
  else
    warn "agy plugin validate reported issues for $TARGET_LINK (run: agy plugin validate $TARGET_LINK)"
  fi
fi

cat <<EOF

Done. Next steps in any project workspace:
  node "$PLUGIN_DIR/dist/cli.js" init --brain kairos --profile balanced --embed lexical
  node "$PLUGIN_DIR/dist/cli.js" stats --json

In Google Antigravity, the plugin loads automatically on the next turn.
EOF
