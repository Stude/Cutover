#!/usr/bin/env bash
# Script to launch the Cutover SaaS Migration Threat Modeling Game locally
set -e

cd "$(dirname "$0")/.."

# Safely load .env if present (without evaluating arbitrary shell commands)
if [ -f .env ]; then
  while IFS= read -r raw_line || [ -n "$raw_line" ]; do
    line="${raw_line%$'\r'}"
    line="${line#"${line%%[![:space:]]*}"}"
    [[ -z "$line" || "$line" == \#* || "$line" != *=* ]] && continue
    key="${line%%=*}"
    val="${line#*=}"
    key="${key%"${key##*[![:space:]]}"}"
    [[ ! "$key" =~ ^[a-zA-Z_][a-zA-Z0-9_]*$ ]] && continue
    case "$key" in
      PATH|IFS|ENV|BASH_ENV|CDPATH|SHELLOPTS|LD_*|DYLD_*|PYTHON*) continue ;;
    esac
    [ -n "${!key:-}" ] && continue
    val="${val#"${val%%[![:space:]]*}"}"
    val="${val%"${val##*[![:space:]]}"}"
    if [[ ( "$val" == \"*\" && ${#val} -ge 2 ) || ( "$val" == \'*\' && ${#val} -ge 2 ) ]]; then
      val="${val:1:${#val}-2}"
    else
      val="${val%%#*}"
      val="${val%"${val##*[![:space:]]}"}"
    fi
    export "$key=$val"
  done < .env
fi

PORT=${PORT:-8080}
HOST=${HOST:-127.0.0.1}
STORAGE_TYPE=${STORAGE_TYPE:-local}

export HOST="${HOST}"
export PORT="${PORT}"
export STORAGE_TYPE="${STORAGE_TYPE}"

for arg in "$@"; do
  if [ "$arg" = "--https" ]; then
    export TLS_ENABLED="true"
  fi
done

tls_norm=$(printf '%s' "${TLS_ENABLED:-false}" | tr '[:upper:]' '[:lower:]')
if { [ "$HOST" = "0.0.0.0" ] || [ "$HOST" = "::" ]; } && [[ "$tls_norm" != "true" && "$tls_norm" != "1" && "$tls_norm" != "yes" ]]; then
  echo "WARNING: Binding to ${HOST} without --https exposes plaintext workshop traffic on all network interfaces." >&2
fi

PYTHON_BIN="python3"
if [ -x ".venv/bin/python" ]; then
  PYTHON_BIN=".venv/bin/python"
fi

exec "$PYTHON_BIN" -B -m app.main "$@"
