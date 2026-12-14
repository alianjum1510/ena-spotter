# Project rules

## Rule 1: everything runs in Docker. Nothing runs on the host Mac.

This rule overrides any other instruction, skill or agent prompt.

- Never run `node`, `npm`, `npx`, `vite`, `tsc`, `python`, `python3`, `pip`, `pytest`, `ruff`,
  `manage.py` or `gunicorn` directly on the host. Run them inside a container:
  `docker compose run --rm <service> …` or a `make` target (each target wraps docker compose).
- Never install toolchains or packages on the host: no `brew install`, `nvm`, `pyenv`,
  global `npm -g` or `pip install`.
- Dependencies live in Docker volumes, never in the repo folder: no `node_modules/` or
  `.venv/` on the host. The compose file mounts named volumes for them.
- Do not use host Python for scripted file edits either. Use the editor tools (Edit/Write).
- Allowed on the host: `docker` / `docker compose`, `make` (which only calls docker),
  `git`, and plain file inspection (`ls`, `cat`, `grep`, `find`).
- `.claude/hooks/docker-only.sh` enforces this. It blocks such commands unless they run
  through docker. Do not disable it.

## Commands

| Task | Command |
|---|---|
| Create `.env` (generated secret; auto-run by dev/prod) | `make env` |
| Run the app (dev, hot reload) | `make dev` → http://localhost:5173 |
| Backend tests | `make test-backend` |
| Frontend tests | `make test-frontend` |
| Lint everything | `make lint` |
| Production image (what gets deployed) | `make prod` → http://localhost:8000 |
| Shell in a container | `docker compose run --rm backend sh` / `docker compose run --rm frontend sh` |

## Project

- Brief: `docs/REQUIREMENTS.md`. Loom script: `docs/LOOM_HANDOFF.md`.
- Backend domain logic: `backend/routing/services/` (pure Python, unit-tested).
- Frontend: `frontend/src/` (React + TypeScript + MapLibre).
- Never push to GitHub or deploy without the user's explicit approval.
- Config/secrets: `.env` (gitignored, never read into images or commits); template and docs in
  `.env.example`. Add new env vars to both `.env.example` and `backend/config/settings.py`.
