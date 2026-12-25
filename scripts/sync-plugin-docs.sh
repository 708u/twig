#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"

DOCS_DIR="$REPO_ROOT/docs/reference"
CLAUDE_SKILL_DIR="$REPO_ROOT/external/claude-code/plugins/twig/skills/twig-guide"
OPENCODE_SKILL_DIR="$REPO_ROOT/external/opencode/plugins/twig/skills/twig-guide"

# Copy all reference docs to both plugins
for SKILL_DIR in "$CLAUDE_SKILL_DIR" "$OPENCODE_SKILL_DIR"; do
  REFERENCES_DIR="$SKILL_DIR/references"
  rm -rf "$REFERENCES_DIR"
  mkdir -p "$REFERENCES_DIR/commands"
  cp "$DOCS_DIR/configuration.md" "$REFERENCES_DIR/"
  cp "$DOCS_DIR/commands"/*.md "$REFERENCES_DIR/commands/"
done

# OpenCode ships the skill from the same source as the Claude Code plugin
mkdir -p "$OPENCODE_SKILL_DIR"
cp "$CLAUDE_SKILL_DIR/SKILL.md" "$OPENCODE_SKILL_DIR/SKILL.md"

echo "Plugin docs synced successfully"
