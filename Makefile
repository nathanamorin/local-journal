.PHONY: dev web-dev web test test-go test-web e2e build docker run-docker fmt

DEV_DATA := $(CURDIR)/.data

# Run the API locally as user "dev" (no SSO). Pair with `make web-dev` for hot reload.
dev:
	JOURNAL_DATA_DIR=$(DEV_DATA) JOURNAL_DEV_USER=dev go run ./cmd/server

# Vite dev server on :5173, proxying /api to `make dev` (it injects the SSO header).
web-dev:
	cd web && npm install && npm run dev

# Build the frontend into web/dist (embedded into the Go binary).
web:
	cd web && npm ci && npm run build

test: test-go test-web

test-go:
	gofmt -l . | (! grep .)
	go vet ./...
	go test ./...

test-web:
	cd web && npm run typecheck && npm test

# End-to-end tests against the real server with the built UI embedded.
e2e: web
	cd web && npx playwright install chromium && npx playwright test

build: web
	CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o local-journal ./cmd/server

docker:
	docker build -t local-journal .

run-docker: docker
	docker run --rm -p 8080:8080 -v $(DEV_DATA):/data -e JOURNAL_DEV_USER=dev local-journal

fmt:
	gofmt -w .
	cd web && npx tsc --noEmit
