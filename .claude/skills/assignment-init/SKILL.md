---
name: assignment-init
description: Start or resume the Spotter Weather-Aware Truck Routing assessment. Checks Docker, then hands the build/verify loop to the assignment-completer agent and reports a requirement checklist. Use when the user types /assignment-init or asks to "run the assignment", "finish the assessment" or "check the deliverables".
---

# /assignment-init

Runs the assessment end to end through the `assignment-completer` subagent.

## Rule 1 (non-negotiable): everything runs in Docker

Nothing runs on the host Mac: no `node`, `npm`, `python`, `pip`, `pytest`, `brew install`,
venvs or host `node_modules`. Use `make` targets or `docker compose run --rm <service> …`.
A PreToolUse hook (`.claude/hooks/docker-only.sh`) blocks violations. See `CLAUDE.md`.

## Steps

1. **Pre-flight** (host-safe checks only):
   - `docker info --format '{{.ServerVersion}}'`. If Docker is not running, stop and ask the
     user to start Docker Desktop. Never fall back to host toolchains.
   - Confirm `docs/REQUIREMENTS.md` exists. If it does not, transcribe it from `fs-assessment-spotter.pdf`.
   - `docker compose build backend` and `make deps` (frontend deps go into a Docker volume).

2. **Delegate**: launch the `assignment-completer` agent with this prompt, plus any extra
   instruction the user passed as `$ARGUMENTS`:

   > Complete or audit the Spotter take-home in this repo against docs/REQUIREMENTS.md.
   > Follow your working loop. Everything runs in Docker (CLAUDE.md rule 1). Run the tests and
   > a live /api/plan call through the containers. Return the requirement checklist table and
   > any unverified items. Do not push or deploy.

3. **Verify the agent's claims** yourself: `make test` and `make lint`. Report the real output.

4. **Deliverables status**: report each of the three client deliverables:
   - GitHub repository: is git initialised, is there a remote, is it pushed?
   - Hosted application: are `render.yaml` and `Dockerfile` present, and is there a live URL in the README?
   - Loom walkthrough: point to `docs/LOOM_HANDOFF.md` (the script).

5. Ask before any outward action (creating the GitHub repo, pushing, deploying).

## Commands (all Docker)

```bash
make dev    # backend :8000 + frontend :5173, hot reload
make test   # pytest + vitest
make lint   # ruff + eslint + tsc
make prod   # production image on :8080 (same image that is deployed)
```
