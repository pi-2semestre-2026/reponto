SHELL := /bin/bash

COMPOSE := $(shell command -v docker >/dev/null 2>&1 && echo docker || (command -v podman >/dev/null 2>&1 && echo podman))

.PHONY: up build reload urls down clean reset check

up: check
	@if [ ! -f .env ]; then \
		if [ -n "$$CODESPACE_NAME" ]; then \
			printf 'NEXT_PUBLIC_API_URL=https://%s-8000.%s\nFRONTEND_ORIGINS=https://%s-3000.%s\n' \
				"$$CODESPACE_NAME" "$$GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN" \
				"$$CODESPACE_NAME" "$$GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN" > .env; \
			echo "criado .env com as URLs públicas do Codespace"; \
		else \
			cp .env.example .env; \
			echo "criado .env a partir do .env.example (localhost)"; \
		fi; \
	fi
	$(COMPOSE) compose up -d --build
	$(COMPOSE) compose ps

reload: check
	$(COMPOSE) compose up -d
	$(COMPOSE) compose ps

build: check
	$(COMPOSE) compose up -d --build $(s)
	$(COMPOSE) compose ps

down: check
	$(COMPOSE) compose down

clean: check
	$(COMPOSE) compose down -v

reset: check
	$(COMPOSE) compose down -v --rmi all
	$(COMPOSE) builder prune -af
	$(MAKE) up

urls:
	@echo "web:   https://$$CODESPACE_NAME-3000.$$GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN"
	@echo "api:   https://$$CODESPACE_NAME-8000.$$GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN"
	@echo "caixa: https://$$CODESPACE_NAME-3301.$$GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN"

check:
	@[ -n "$(COMPOSE)" ] || { echo "nenhum docker ou podman encontrado; instale um dos dois"; exit 1; }
