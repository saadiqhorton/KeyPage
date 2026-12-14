# KeyPage

Self-hosted, single-user API key vault.

## Status

**v1** — full self-hosting surface shipped:

- Vault setup, unlock, recovery, and session lock
- Key Entry CRUD (add, edit, delete with confirmation)
- Dashboard views: Card Grid (default), Table, and List
- Search (label, Service, description) and tag filters
- Settings: change Master Password, recovery codes, session timeout, encrypted backup import/export

## What KeyPage does

- **Client-side encryption** — API keys are encrypted in the browser before they reach the server. The Master Password never leaves your browser.
- **Single-user vault** — one deployment, one person. Not a password manager; it stores third-party API keys and related metadata.
- **Dark-only, desktop-first UI** — polished on 1024px+ screens; mobile gets a basic stacked fallback.
- **SQLite on a bind mount** — all persistent state lives under `./data` on the host.
- **Docker on your LAN** — one container on port **9090**; reach it from other devices on your network.

## Screenshots

Unlock with your Master Password:

![Unlock screen](docs/images/unlock.png)

Card Grid dashboard (default view):

![Dashboard card grid](docs/images/dashboard-cards.png)

Table view with search and tag filters:

![Dashboard table view](docs/images/dashboard-table.png)

Settings — Master Password, recovery codes, session timeout, and encrypted backup:

![Settings](docs/images/settings.png)

## Requirements

The one-shot / Docker path needs **Git** and **Docker** (Compose v2) on the host — see [Quick start](#quick-start-docker).

Practical floor (not a hard guarantee): about **1 vCPU** and **~1 GB RAM** free for a comfortable VM (512 MB–1 GB for the container; 256 MB is too tight), plus a few hundred MB of disk for the image and `./data`.

Keep port `9090` off the public internet. KeyPage needs an HTTPS front end for first-time setup. For remote access, see [Run KeyPage on a VPS](docs/vps.md).

## Quick start (Docker)

For a public server, follow the [VPS setup guide](docs/vps.md) to set up HTTPS and keep port 9090 private.

One-shot install (clones the small deployment files into `~/keypage`, downloads the prebuilt image, and starts):

```bash
curl -fsSL https://raw.githubusercontent.com/saadiqhorton/KeyPage/main/scripts/install.sh | bash
```

Requires **Git** and **Docker** (Compose v2) on the host — not Node or pnpm. To update an existing install, use [Updates](#updates). Setup token after the one-line installer: `cat ~/keypage/data/setup-token` (or `cat ${KEYPAGE_DIR}/data/setup-token` if you overrode `KEYPAGE_DIR`).

Before an upgrade, create and verify an off-box vault backup with the
[`backup procedure`](docs/backups.md). The updater also keeps a local rollback
snapshot, but that is not an off-box backup.

Already have the repo checked out?

```bash
bash scripts/install.sh
cat ./data/setup-token
```

Normal installs never compile KeyPage on your machine. Contributors can opt into a local source build with `KEYPAGE_BUILD_LOCAL=1 bash scripts/install.sh`.

Open [http://localhost:9090](http://localhost:9090) on the host, or `http://<LAN-IP>:9090` from another device on your network. The default listen port is **9090** (`DEFAULT_LISTEN_PORT` in `packages/shared`; override with `PORT`). Installer default directory: `~/keypage` (override with `KEYPAGE_DIR`).

### What `docker compose` does

| Piece | Detail |
|-------|--------|
| Image | Pulls the tested public `ghcr.io/saadiqhorton/keypage` image and pins the running install to its immutable digest |
| Port | Publishes port `9090` on all host interfaces by default (same as `DEFAULT_LISTEN_PORT`). Restrict it with `KEYPAGE_BIND` |
| Data | Bind-mounts `./data` → `/app/data` (SQLite and runtime state) |
| Restart | `unless-stopped` |
| Config | Optional `.env` at the repo root (see [Environment variables](#environment-variables)); compose loads it when present |

On first launch you are guided through vault setup. See [First run](#first-run).

### Logs, status, and health

```bash
docker compose logs -f keypage    # follow container logs
docker compose ps                 # running state
curl -sS http://127.0.0.1:9090/api/health   # {"status":"ok",...} when healthy
```

The image includes a Docker `HEALTHCHECK` that hits `/api/health` on `$PORT` inside the container (default **9090**).

## First run

1. **Get your setup token** — On first boot of an unclaimed vault, KeyPage writes a one-time setup token to the compose data dir (mode `0600`; installer default `~/keypage/data/setup-token`, or `$KEYPAGE_DIR/data/setup-token` if you overrode `KEYPAGE_DIR`). It is not printed to container logs. Retrieve it with:
   - One-line installer: `cat ~/keypage/data/setup-token`
   - Repo checkout / `docker compose` from the clone: `cat ./data/setup-token`
   - In-container (always the image path): `docker compose exec keypage cat /app/data/setup-token`
   Anyone who can reach KeyPage can open the setup screen. The token protects the vault claim and expires after 15 minutes.
   Use HTTPS for setup. Set `KEYPAGE_PUBLIC_ORIGIN` and a narrow `KEYPAGE_TRUSTED_PROXIES` allowlist when HTTPS ends at a proxy.
2. **Setup** — Open the app. If the vault is new, you are redirected to `/setup`. Paste the setup token and choose a Master Password (minimum 12 characters). KeyPage derives your encryption key in the browser and sends only a login verifier to the server.
3. **Recovery codes** — After setup, 10 one-time recovery codes are shown and a `keypage-recovery-codes-*.txt` file downloads automatically. Save this file offline before continuing. Any single unused code can reset your Master Password later.
4. **Unlock** — After a page reload (or when the vault locks from inactivity), enter your Master Password on `/unlock` to decrypt keys in the browser. A valid session cookie alone does not unlock the vault - the encryption key lives only in memory until you log in again.
5. **Dashboard** — Add Key Entries (label, Service, description, tags, key value). Switch between Card Grid, Table, and List views. Search and filter by tags. Keys are masked by default; use reveal and copy (clipboard auto-clears after a timeout; requires HTTPS or localhost — LAN HTTP Copy fails closed).
6. **Settings** — Change Master Password (re-encrypts all entries client-side), view or regenerate recovery codes, adjust session inactivity timeout (15/20/25/30 minutes), and export or import an encrypted backup file.

To start over with a fresh vault (destroys all stored data):

```bash
docker compose down && rm -f data/keypage.db* data/setup-token
```

For local development without Docker, delete `data/keypage.db`, `data/keypage.db-wal`, `data/keypage.db-shm`, and `data/setup-token` instead.

**Lost the setup token?** Stop the app, delete `data/setup-token`, and start it again — a new token is minted into that file. Only possible with host access, which is the point.

### Homelab / LAN first-time setup

KeyPage refuses first-time setup at `http://<LAN-IP>:9090` by default. The emergency override, `KEYPAGE_ALLOW_INSECURE_LOCAL_SETUP=true`, works only when KeyPage sees a direct loopback connection. It is unreliable with Docker because even a request from the server to its own published port can appear to come from the Docker bridge gateway.

Use an HTTPS address for setup. Tailscale Serve, Caddy with a local domain and a certificate your browser trusts, and Cloudflare Tunnel are options. Set `KEYPAGE_PUBLIC_ORIGIN` to the HTTPS address and `KEYPAGE_TRUSTED_PROXIES` to the proxy peer that KeyPage sees. See [Run KeyPage on a VPS](docs/vps.md) for the Docker gateway lookup and proxy configuration.

**Trusted home network shortcut.** If you only use KeyPage on a home network you trust and don't want to set up HTTPS, you can add `KEYPAGE_REQUIRE_HTTPS_SETUP=false` to `.env`, run `docker compose up -d`, finish setup, then remove the line (or set it back to `true`) and run `docker compose up -d` again. While it is off, the setup token and your login verifier travel unencrypted, so anyone watching that network could see them. Never do this over the internet. Confirm the line is gone before you walk away: `grep KEYPAGE_REQUIRE_HTTPS_SETUP .env` should print only the `KEYPAGE_REQUIRE_HTTPS_SETUP=true` line.

After setup, existing-vault login works over LAN HTTP if the port is reachable on the LAN and `KEYPAGE_PUBLIC_ORIGIN` is unset or matches that LAN address. If you keep the HTTPS origin configured, keep using that address. Clipboard copy requires HTTPS or localhost.

## Data persistence and the `./data` volume

SQLite and all runtime state live under **`./data`** at the repository root. Docker maps it to `/app/data` inside the container. The directory is created on first run.

| File / path | Purpose |
|-------------|---------|
| `keypage.db` | Main SQLite database (encrypted key blobs, metadata, sessions, settings) |
| `keypage.db-wal`, `keypage.db-shm` | SQLite WAL sidecar files (present while the DB is open) |
| `setup-token` | First-boot setup token (mode `0600`); deleted once the vault is claimed |

The `data/` directory is listed in `.gitignore` and is bind-mounted (`./data` → `/app/data`). The vault lives on that volume, outside source-control reach — never commit it, and the updater will not check it out or reset it.

### Permissions (UID 1000)

The container runs as the `node` user (UID **1000**). The entrypoint ensures `/app/data` is owned by that user. If you see permission errors writing to `./data` on the host:

```bash
sudo chown -R 1000:1000 ./data
```

### Backups

- **Volume copy** — Stop the container (or copy while running at your own risk) and back up the entire `./data` directory. Restoring is the reverse: place files back and start the container.
- **Encrypted export** — In Settings, export a `keypage-backup` JSON file encrypted with your Master Password. Safer for off-box storage; use Import on another instance or after a fresh install to merge entries. Import only accepts files exported by KeyPage with unmodified KDF settings.

### Updates

From an existing Docker / one-line install (`~/keypage` by default), including checkouts created before `scripts/update.sh` existed:

```bash
curl -fsSL https://raw.githubusercontent.com/saadiqhorton/KeyPage/main/scripts/update.sh | bash
```

That one command fetches the updater from `main`, advances the small checkout, downloads the already-built image, snapshots the stopped data directory, and restarts the container. It does **not** install pnpm packages, compile TypeScript, build the web UI, or build a Docker image on your machine. Unchanged layers are reused, so a routine update is normally the image download plus a few seconds of restart time.

The image is selected by the exact 40-character source commit, verified against its OCI revision label, resolved to an immutable registry digest, and saved in `docker-compose.override.yml`. That generated file is gitignored, so later source updates cannot overwrite the pinned image. The new image is downloaded before the running container is stopped. If startup or health validation fails, the updater restores both the previous image and the stopped pre-upgrade data snapshot automatically. The entire `./data` bind-mount is preserved, including SQLite WAL and SHM files. Builds made with `KEYPAGE_BUILD_LOCAL=1` are pinned the same way (to `keypage:local`), so a later plain `docker compose up -d` never swings back to an older pinned image.

Once the checkout has the script:

```bash
cd ~/keypage && bash scripts/update.sh
```

The updater fetches `KEYPAGE_REF` (default: the newest release tag on the remote, e.g. `v1.0.3`; `main` only when no release exists yet, or when explicitly set) and resets tracked deployment files to that tip — including depth-1 one-line installs, which cannot `pull --ff-only`. `./data` is never in those pathspecs. If origin is not the KeyPage repo, fetch fails, the tested image is unavailable, its source label does not match, or vault files are tracked in git, it exits before stopping the existing container. Vault files are not deleted.

For a failed upgrade, use the bounded, snapshot-based [rollback runbook](docs/rollback.md). It restores pre-upgrade data before starting an older revision because database migrations are forward-only.

If `/api/health` does not come back, the script exits non-zero after restoring the previous image and its matching data snapshot. It keeps the failed candidate data separately for diagnosis.

If you terminate TLS elsewhere (reverse proxy or a personal Tunnel), update the container this way; keep targeting the same host port. Expect brief downtime while the container restarts.

Local source builds are a developer-only escape hatch:

```bash
KEYPAGE_BUILD_LOCAL=1 docker compose -f docker-compose.yml -f docker-compose.build.yml up -d --build
```

Normal installs and updates never use this path.

The `Dockerfile` pins `node:22-alpine` by digest (`node:22-alpine@sha256:…`) so rebuilds stay on the same Node/Alpine. To take a newer official image on purpose:

```bash
docker buildx imagetools inspect node:22-alpine --format '{{json .Manifest.Digest}}'
```

Replace both `FROM node:22-alpine@sha256:…` lines (`AS base` and `AS runtime`) with that digest. Keep the slim runtime (`pnpm deploy` + a fresh alpine stage) — do not switch runtime back to `FROM build`. GitHub Actions builds and publishes this image once for users.

## Secure context (Web Crypto vs fallback)

`crypto.subtle` (Web Crypto) is only available in a **secure context**. Use `http://localhost:9090` on the same machine, or HTTPS via a reverse proxy if you expose the app beyond localhost.

Plain HTTP to a LAN IP (e.g. `http://192.168.1.x:9090`) is **not** a secure context. The JavaScript crypto fallback (`@noble/*`) keeps existing-vault login compatible, but first-boot setup is rejected over clear HTTP by default. Use HTTPS for setup. The temporary `KEYPAGE_ALLOW_INSECURE_LOCAL_SETUP=true` recovery override applies only to a client connected directly from loopback, not a LAN or proxied client.

If a reverse proxy rewrites `Host` or terminates TLS, set `KEYPAGE_PUBLIC_ORIGIN` to the exact browser origin and set `KEYPAGE_TRUSTED_PROXIES` to the proxy's narrow IP/CIDR allowlist. KeyPage ignores forwarded protocol and host headers from every other peer. Keep port `9090` unreachable from the public internet and ensure clients cannot bypass the trusted proxy path.

## Environment variables

Copy `.env.example` to `.env` and adjust as needed. Compose loads `.env` when present (`required: false`). See [Run KeyPage on a VPS](docs/vps.md) for the bind address and HTTPS proxy settings.

| Variable | Default | Description |
|----------|---------|-------------|
| `PORT` | `9090` (`DEFAULT_LISTEN_PORT`) | HTTP listen port |
| `HOST` | `0.0.0.0` (`DEFAULT_LISTEN_HOST`) | Bind address |
| `KEYPAGE_BIND` | Docker's default bind address | Docker Compose host address for port 9090. Use `127.0.0.1` with a reverse proxy on the VPS |
| `KEYPAGE_DATA_DIR` | `./data` (local); `/app/data` (Docker image) | Persistent data directory (SQLite, etc.) |
| `KEYPAGE_WEB_DIR` | `apps/web/dist` (relative to API package); `/app/apps/web/dist` (Docker image) | Path to the built web UI served as static files |
| `LOG_LEVEL` | `info` | Fastify log level |
| `KEYPAGE_TRUSTED_PROXIES` | *(empty)* | Comma-separated trusted proxy IP/CIDR allowlist. Only these peers may supply forwarded protocol/host headers |
| `KEYPAGE_PUBLIC_ORIGIN` | *(unset)* | Exact browser origin, such as `https://keys.example.com`; required operator control for proxied/remote use and used for Host/protocol/Origin checks |
| `KEYPAGE_REQUIRE_HTTPS_SETUP` | `true` | Reject initial claim over clear HTTP |
| `KEYPAGE_ALLOW_INSECURE_LOCAL_SETUP` | `false` | Temporary recovery override for a direct loopback claim only |
| `KEYPAGE_SETUP_TOKEN_TTL_MINUTES` | `15` | First-boot token lifetime; an expired token is replaced on restart |
| `KEYPAGE_SESSION_IDLE_MINUTES` | *(unset)* | Lock the vault after this many minutes without activity (valid range 15–30; Settings options are 15, 20, 25, 30). When set, pins the timeout: the Settings control becomes read-only and `PATCH /api/settings` is rejected. Leave unset to manage timeout from Settings |
| `KEYPAGE_SESSION_ABSOLUTE_HOURS` | `12` | Maximum session lifetime regardless of activity |
| `KEYPAGE_CLIPBOARD_CLEAR_SECONDS` | `30` | Seconds before copied key material is cleared from the clipboard (valid range 5–300) |
| `KEYPAGE_LOGIN_MAX_ATTEMPTS` | `5` | Failed login or recovery attempts before a temporary lockout |
| `KEYPAGE_LOGIN_LOCKOUT_MINUTES` | `5` | Duration of login/recovery lockout after max failed attempts |
| `KEYPAGE_LOGIN_FAILURE_WINDOW_SECONDS` | `900` | Sliding window for counting failed login/recovery attempts |

## Local development

```bash
pnpm install
pnpm dev
```

`pnpm dev` runs Turbo in parallel: Vite on the web app, `tsx watch` on the API. The API listens on port **9090**.

```bash
pnpm typecheck   # TypeScript across the monorepo
pnpm test        # API unit tests
```

## Production without Docker

```bash
pnpm build
KEYPAGE_WEB_DIR=apps/web/dist pnpm start
```

Listens on port **9090** by default. Set `KEYPAGE_DATA_DIR` if you want data outside `./data`.

## Project layout

| Path | Role |
|------|------|
| `apps/web` | React + Vite + Tailwind UI |
| `apps/api` | Fastify server (API + static web) |
| `packages/shared` | Shared types, Service Catalog, constants |

See [CONTEXT.md](CONTEXT.md) for product scope, security model, and glossary.

## What's not here yet

Not implemented in v1:

- Provider integrations (automatic key refresh/rotation)
- Activity log UI (events are stored server-side; no history screen)
- Polished mobile UX
- Light theme
- Multi-user accounts
