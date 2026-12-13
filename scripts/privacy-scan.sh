#!/usr/bin/env bash
set -euo pipefail

PATTERNS_FILE="${PRIVACY_PATTERNS:-.privacy-patterns}"

if [[ ! -f "$PATTERNS_FILE" ]]; then
  echo "privacy-scan: patterns file not found ($PATTERNS_FILE); skipping" >&2
  exit 0
fi

# Read and validate non-empty, non-comment regex lines without ever echoing pattern text.
PATTERNS=()
pat_lineno=0
while IFS= read -r line || [[ -n "$line" ]]; do
  pat_lineno=$((pat_lineno + 1))
  line="${line%$'\r'}"
  [[ -z "$line" || "$line" == \#* ]] && continue
  rc=0
  printf '' | grep -E -e "$line" >/dev/null 2>&1 || rc=$?
  if [[ $rc -ge 2 ]]; then
    echo "privacy-scan: invalid regex in ${PATTERNS_FILE}:${pat_lineno}" >&2
    exit 2
  fi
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

GREP_ARGS=(-E -n -h -I)
for pat in "${PATTERNS[@]}"; do
  GREP_ARGS+=(-e "$pat")
done

FOUND=0

scan_output() {
  local file_label="$1"
  local out="$2"
  while IFS=: read -r lineno _rest; do
    [[ -n "$lineno" ]] || continue
    echo "${file_label}:${lineno}"
    FOUND=1
  done <<< "$out"
}

if [[ $# -eq 0 || "$1" == "--staged" ]]; then
  while IFS= read -r -d '' f; do
    should_skip "$f" && continue
    rc=0
    out="$(git show ":$f" 2>/dev/null | grep "${GREP_ARGS[@]}" 2>/dev/null)" || rc=$?
    if [[ $rc -ge 2 ]]; then
      echo "privacy-scan: grep failed while scanning staged file ${f}" >&2
      exit 2
    fi
    if [[ $rc -eq 0 && -n "$out" ]]; then
      scan_output "$f" "$out"
    fi
  done < <(git diff --cached --name-only -z --diff-filter=ACM)
else
  FILES=()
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

  for f in "${FILES[@]}"; do
    rc=0
    out="$(grep "${GREP_ARGS[@]}" -- "$f" 2>/dev/null)" || rc=$?
    if [[ $rc -ge 2 ]]; then
      echo "privacy-scan: grep failed while scanning ${f}" >&2
      exit 2
    fi
    if [[ $rc -eq 0 && -n "$out" ]]; then
      scan_output "$f" "$out"
    fi
  done
fi

exit "$FOUND"
