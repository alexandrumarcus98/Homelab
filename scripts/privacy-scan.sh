#!/usr/bin/env bash
set -euo pipefail

PATTERNS_FILE="${PRIVACY_PATTERNS:-.privacy-patterns}"

if [[ ! -f "$PATTERNS_FILE" ]]; then
  echo "privacy-scan: patterns file not found ($PATTERNS_FILE); skipping" >&2
  exit 0
fi

# Read non-empty, non-comment regex lines into an array.
PATTERNS=()
while IFS= read -r line || [[ -n "$line" ]]; do
  line="${line%$'\r'}"
  [[ -z "$line" || "$line" == \#* ]] && continue
  PATTERNS+=("$line")
done < "$PATTERNS_FILE"

if [[ ${#PATTERNS[@]} -eq 0 ]]; then
  exit 0
fi

should_skip() {
  local p="$1"
  case "$p" in
    pnpm-lock.yaml|*/pnpm-lock.yaml|package-lock.json|*/package-lock.json) return 0 ;;
    node_modules/*|*/node_modules/*|dist/*|*/dist/*|.git/*|*/.git/*|coverage/*|*/coverage/*) return 0 ;;
    .privacy-patterns|*/.privacy-patterns) return 0 ;;
  esac
  return 1
}

FILES=()
if [[ $# -eq 0 || "$1" == "--staged" ]]; then
  while IFS= read -r -d '' f; do
    should_skip "$f" && continue
    [[ -f "$f" ]] && FILES+=("$f")
  done < <(git diff --cached --name-only -z --diff-filter=ACM)
else
  for arg in "$@"; do
    if [[ -d "$arg" ]]; then
      while IFS= read -r -d '' f; do
        rel="${f#./}"
        should_skip "$rel" && continue
        FILES+=("$f")
      done < <(find "$arg" -type f -print0)
    elif [[ -f "$arg" ]]; then
      rel="${arg#./}"
      should_skip "$rel" && continue
      FILES+=("$arg")
    fi
  done
fi

if [[ ${#FILES[@]} -eq 0 ]]; then
  exit 0
fi

GREP_ARGS=(-E -n -h -I)
for pat in "${PATTERNS[@]}"; do
  GREP_ARGS+=(-e "$pat")
done

FOUND=0
for f in "${FILES[@]}"; do
  # Extract only line numbers so matched text is never printed.
  while IFS=: read -r lineno _rest; do
    [[ -n "$lineno" ]] || continue
    echo "${f}:${lineno}"
    FOUND=1
  done < <(grep "${GREP_ARGS[@]}" -- "$f" 2>/dev/null || true)
done

exit "$FOUND"
