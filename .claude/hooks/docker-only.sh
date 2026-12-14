#!/bin/sh
# PreToolUse hook for Bash: enforces CLAUDE.md rule 1, "everything runs in Docker".
# Blocks host invocations of language toolchains and package managers. Commands that
# go through docker (docker run / docker compose) or make (whose targets call docker)
# are allowed.

input=$(cat)
# Pull the "command" string out of the hook JSON without needing jq or python on the host.
cmd=$(printf '%s' "$input" | sed -n 's/.*"command"[[:space:]]*:[[:space:]]*"\(.*\)"[[:space:]]*,[[:space:]]*"description".*/\1/p')
[ -z "$cmd" ] && cmd=$(printf '%s' "$input" | sed -n 's/.*"command"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p')

# Anything that starts with docker / make is fine: the tools run inside containers.
case "$cmd" in
  docker\ *|make|make\ *|cd\ *\&\&\ docker\ *|cd\ *\&\&\ make*) exit 0 ;;
esac

# Match a tool only in command position (start, or after ; & | ( ` $( ), optionally with a
# path such as backend/.venv/bin/python, so `grep python README.md` is not blocked.
blocked='(^|[;&|(`]|\$\()[[:space:]]*([^[:space:];&|]*/)?(node|npm|npx|pnpm|yarn|vite|tsc|vitest|eslint|python|python3|python3\.[0-9]+|pip|pip3|pytest|ruff|uv|gunicorn|nvm|pyenv)([[:space:]]|$|;)|brew[[:space:]]+(install|upgrade|reinstall)|manage\.py'

if printf '%s' "$cmd" | grep -Eq "$blocked"; then
  echo "Blocked by project rule (CLAUDE.md, rule 1): everything runs in Docker, nothing on the host Mac. Use 'docker compose run --rm backend|frontend …' or a make target instead." >&2
  exit 2
fi
exit 0
