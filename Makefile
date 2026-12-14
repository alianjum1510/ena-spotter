# Every target runs inside Docker (CLAUDE.md, rule 1). Nothing executes on the host.
DC = docker compose
FE = $(DC) run --rm --no-deps frontend sh -c
BE = $(DC) run --rm --no-deps backend

.PHONY: env dev down deps test test-backend test-frontend lint typecheck prod clean

env: .env       ## create .env from .env.example with a generated secret (never overwrites)

# Used as an order-only prerequisite (| .env): created once, never regenerated over your edits.
.env:
	@docker run --rm -v "$(CURDIR):/w" -w /w python:3.12-slim python -c \
	  "import secrets; k = secrets.token_urlsafe(50); \
	   lines = open('.env.example').readlines(); \
	   out = ['DJANGO_SECRET_KEY=' + k + '\n' if l.startswith('DJANGO_SECRET_KEY=') else l for l in lines]; \
	   open('.env', 'w').writelines(out)"
	@chmod 600 .env
	@echo "Created .env with a generated DJANGO_SECRET_KEY (gitignored; edit it freely)."

dev: | .env     ## app with hot reload -> http://localhost:5173 (API on :8000)
	$(DC) up --build backend frontend

down:
	$(DC) down

deps:           ## install frontend deps into the Docker volume
	$(FE) "npm install --no-audit --no-fund"

test: test-backend test-frontend

test-backend:
	$(BE) pytest -q

test-frontend: deps
	$(FE) "npx vitest run"

lint: deps
	$(BE) ruff check .
	$(BE) ruff format --check .
	$(FE) "npx eslint src && npx tsc -b"

typecheck: deps
	$(FE) "npx tsc -b"

prod: | .env    ## production image -> http://localhost:8080
	$(DC) --profile prod up --build prod

clean:
	$(DC) down -v --remove-orphans
