# Development guide

Technical setup and workflow for contributors. For onboarding and contribution expectations, see [CONTRIBUTING.md](./CONTRIBUTING.md).

Extended install notes: [../docs/options/installation.md](../docs/options/installation.md)

---

## Setup

### Requirements

- Node.js ≥ 26
- pnpm 12 (install the `packageManager`-pinned version with `npm install --global pnpm@12.27.0`)
- PostgreSQL (default) or SQLite for solo dev

### Quick start

From the `esiana-core` root:

```bash
npm install --global pnpm@12.27.0
pnpm install
cp backend/.env.example backend/.env
cp frontend/.env.example frontend/.env
```

**Database setup** — pick one engine (see [Database: PostgreSQL vs SQLite](#database-postgresql-vs-sqlite) below). For PostgreSQL:

```bash
pnpm run db:generate
pnpm run db:migrate:deploy
```

Terminal 1 — backend:

```bash
pnpm run dev:backend
```

Terminal 2 — frontend:

```bash
pnpm run dev:frontend
```

Open **http://localhost:5173**.

### Ports and proxy

- Backend defaults to **PORT=3001** (`backend/.env.example`)
- Vite runs on **5173** and proxies `/api` + `/uploads` to **http://localhost:3001** by default (same as backend)
- Override only if your backend uses a different port: set `VITE_API_PROXY_TARGET` in `frontend/.env` (copy from `frontend/.env.example`)

If the UI shows `Request failed: 500` on every API call while the backend log looks healthy, check the Vite terminal for `http proxy error` / `ECONNREFUSED` — the proxy target likely does not match `PORT` in `backend/.env`.

### Repository layout

| Path | Purpose |
|------|---------|
| `/backend` | Node.js, Express, TypeScript, Prisma |
| `/frontend` | React, Vite, Tailwind CSS, TypeScript |
| `/shared` | Cross-workspace types and helpers |
| `/plugins` | Runtime plugin install directory (`PLUGINS_DIR`) — empty by default; not vendored in git |
| `/docs` | In-repo engineering audits and internal specs |
| `../docs` | Documentation wiki (features, API, self-hosting, plugin development) |
| `../community-plugins` | Official plugin catalog (sibling repo) |

### Plugins

Check out [`community-plugins`](../community-plugins) beside `esiana-core` for first-party packages and the catalog index, then either:

```bash
pnpm run plugins:link   # copy packages into PLUGINS_DIR for local dev
```

or install from Admin → Sync Registry (default blob URL in [`community-plugins/README.md`](../community-plugins/README.md)).

Restart the backend after manifest changes. See [plugins/README.md](./plugins/README.md) and [../docs/plugin-development/getting-started.md](../docs/plugin-development/getting-started.md).

### Area-specific guides

- [backend/DEVELOPMENT.md](./backend/DEVELOPMENT.md) — Prisma, tenant isolation, API patterns, backend tests
- [frontend/DEVELOPMENT.md](./frontend/DEVELOPMENT.md) — components, design tokens, surfaces, accessibility

---

## Commands

Root scripts from [package.json](./package.json):

| Script | Purpose |
|--------|---------|
| `pnpm run dev:backend` | Start backend dev server |
| `pnpm run dev:frontend` | Start Vite dev server |
| `pnpm run build` | Build all workspaces |
| `pnpm run db:generate` | Regenerate Prisma client |
| `pnpm run db:migrate:deploy` | Apply migrations (PostgreSQL) |
| `pnpm run db:migrate:deploy:sqlite` | Apply pending SQLite migrations without deleting `dev.db` |
| `pnpm run db:migrate:reset:sqlite` | Delete `dev.db` and apply all SQLite migrations |
| `pnpm run db:migrate` | Create/apply migrations interactively (PostgreSQL) |
| `pnpm run db:push` | Push schema without migrations (Postgres disposable dev only) |
| `pnpm run plugins:link` | Copy sibling `community-plugins` packages into `PLUGINS_DIR` |
| `pnpm run seed-campaign` | Run campaign seeder CLI |

---

## Testing

Backend tests (from repo root):

```bash
cd backend && pnpm test
```

Add or update tests when you change behavior, tenant isolation, or migrations. Co-locate `*.test.ts` files with the modules they cover.

---

## Database: PostgreSQL vs SQLite

Esiana supports both engines with one portable schema. **PostgreSQL is the committed default** and matches production/Docker. **SQLite** is for solo local dev without running Postgres.

| | PostgreSQL (default) | SQLite (solo dev) |
|--|---------------------|-------------------|
| When to use | Production parity, team dev, Docker | Quick local setup, no DB server |
| `schema.prisma` | Leave `provider = "postgresql"` | Local edit: `provider = "sqlite"` (**do not commit**) |
| `backend/.env` | `DATABASE_URL=postgresql://…` | `DATABASE_URL="file:./dev.db"` |
| | `DATABASE_PROVIDER=postgresql` | `DATABASE_PROVIDER=sqlite` |
| Apply schema | `pnpm run db:migrate:deploy` | `pnpm run db:migrate:deploy:sqlite` |
| Avoid | — | `db:push`, plain `db:migrate:deploy` |

Committed migration SQL uses Postgres column types (`TIMESTAMP(3)`, `JSONB`) for deploy parity. Prisma's SQLite client requires `DATETIME` and `TEXT` — the `deploy-sqlite-migrations.mjs` script patches types at deploy time without changing tracked migration files.

After any provider or schema change:

```bash
pnpm run db:generate
# then the deploy command for your engine (see table above)
```

Restart the backend so Prisma Client reloads.

Details: [backend/prisma/README.md](./backend/prisma/README.md) · [backend/DEVELOPMENT.md](./backend/DEVELOPMENT.md)

Schema changes require maintainer review — see [docs/audits/migration-audit.md](./docs/audits/migration-audit.md).

---

## Docker

Local compose smoke (matches CI `docker-build` job):

```bash
docker compose config --quiet
docker build -f docker/esiana.Dockerfile -t esiana:local .
```

Operator deployment: [../docs/self-hosting/docker.md](../docs/self-hosting/docker.md) · [docs/deployment/self-hosting-runbook.md](./docs/deployment/self-hosting-runbook.md)

---

## Branch strategy

- `develop` is the primary development branch
- Feature work targets `develop`
- `main` represents release-ready code
- Releases merge `develop` into `main` and tag `vX.Y.Z`

Full steward and merge rules: [GOVERNANCE.md](./GOVERNANCE.md).

---

## CI expectations

[`.github/workflows/build.yml`](./.github/workflows/build.yml) runs on pull requests to `main` and `develop`:

| Job | What it checks |
|-----|----------------|
| `build` | `pnpm install`, Prisma generate, workspace build |
| `test-sqlite` | SQLite migrate deploy (type-normalized) + backend test suite |
| `test-postgres` | Baseline migration validation + Postgres migrate deploy + backend tests |
| `docker-build` | `docker compose config` + amd64 image build (Buildx + GHA cache) |

All checks must pass before merge.

Campaign-scoped routes must include tenant isolation (`campaignId` in reads/writes). See [docs/security/tenant-isolation-audit.md](./docs/security/tenant-isolation-audit.md).

User-facing release notes belong on [GitHub Releases](https://github.com/Esiana-ttrpg/esiana-core/releases). Deferred and open work: [GitHub Issues](https://github.com/Esiana-ttrpg/esiana-core/issues).

Do not commit secrets (`.env`, credentials, local databases).

---

## Nightly builds

[`.github/workflows/nightly.yml`](./.github/workflows/nightly.yml) runs on a daily schedule against `develop`, and can also be started with `workflow_dispatch`.

- Change detection compares `develop` HEAD to the moving Git tag `nightly`. If they already match, the workflow exits successfully without building or publishing.
- When `develop` has advanced (or `workflow_dispatch` is started with `force: true`), the pipeline validates, builds, and publishes multi-arch images tagged `nightly` and `nightly-YYYYMMDD-<shortsha>` to GHCR and Docker Hub.
- The `nightly` Git tag is force-updated to the built commit **only after** every required build and publish step succeeds. A failed run leaves the existing tag untouched so the same commit remains eligible on the next run.
- Nightly automation is unrelated to semver release tags (`vX.Y.Z`), does not create GitHub Releases, and does not move `:latest`.

## Maintainer release

Release authority and tagging rules: [GOVERNANCE.md](./GOVERNANCE.md).

Before tagging `vX.Y.Z` on `main`:

1. Review and edit GitHub Release notes after the workflow runs (generated from merged PRs since the previous tag)
2. Complete [docs/release/release-checklist.md](./docs/release/release-checklist.md) with human maintainer attestation
3. Tag on `main` — the [release workflow](.github/workflows/release.yml) publishes GHCR images (required), mirrors to Docker Hub (best effort), and creates the GitHub Release
