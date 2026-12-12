# Install KeyPage on a VPS

Run these commands over SSH on a Linux VPS. Replace `keys.example.com` with your own hostname throughout.

## 1. Prepare the VPS

1. Install Git, curl, Docker Engine 28 or newer, and the Docker Compose plugin. Follow the Docker Engine instructions for your Linux distribution. [Docker installation guide](https://docs.docker.com/engine/install/)
2. Check that `docker info` and `docker compose version` work from your SSH account.
3. In your VPS provider's firewall, keep SSH open and allow TCP ports 80 and 443. Block inbound port 9090 for IPv4 and IPv6. Docker can bypass UFW rules for published ports.
4. Point your hostname's DNS A record at the VPS public IPv4 address. If you publish an AAAA record, point it at the VPS public IPv6 address.

## 2. Install KeyPage on loopback

Select a KeyPage release tag that includes `KEYPAGE_BIND`. You can use `main` once it includes the setting and its container image has been published. Use the same ref for the clone and installer.

```bash
KEYPAGE_REF=main
git clone --depth 1 --branch "$KEYPAGE_REF" https://github.com/saadiqhorton/KeyPage.git ~/keypage
cd ~/keypage
cp .env.example .env
printf '\nKEYPAGE_BIND=127.0.0.1\n' >> .env
docker compose config
```

Check that `ports` shows `host_ip: 127.0.0.1` for port 9090 before you start KeyPage. If it shows another address or omits `host_ip`, choose a ref that supports `KEYPAGE_BIND` before proceeding.

```bash
KEYPAGE_REF="$KEYPAGE_REF" bash scripts/install.sh
docker compose port keypage 9090
```

The port command should print `127.0.0.1:9090`. The installer checks local HTTP for health. You will claim the vault over HTTPS after the proxy is ready.

## 3. Set up HTTPS

If you already run a reverse proxy on the VPS, route your HTTPS hostname to `http://127.0.0.1:9090`. Preserve the public Host and have the proxy set `X-Forwarded-Proto` to `https`.

To use Caddy, create a separate Compose project. Caddy obtains and renews certificates and redirects HTTP to HTTPS. [Caddy automatic HTTPS](https://caddyserver.com/docs/automatic-https)

```bash
mkdir -p ~/keypage-proxy
cd ~/keypage-proxy
cat > compose.yaml <<'EOF'
services:
  caddy:
    image: caddy:2
    network_mode: host
    restart: unless-stopped
    volumes:
      - ./Caddyfile:/etc/caddy/Caddyfile:ro
      - caddy_data:/data
      - caddy_config:/config
volumes:
  caddy_data:
  caddy_config:
EOF
cat > Caddyfile <<'EOF'
keys.example.com {
    reverse_proxy 127.0.0.1:9090
}
EOF
docker compose up -d
```

For a host proxy that connects through the published loopback port, KeyPage sees the Docker bridge gateway as the peer. Use the gateway for your container.

```bash
cd ~/keypage
docker inspect --format '{{range .NetworkSettings.Networks}}{{.Gateway}}{{end}}' keypage
```

Add these lines to `~/keypage/.env`. Replace `172.18.0.1` with the gateway you just printed.

```dotenv
KEYPAGE_PUBLIC_ORIGIN=https://keys.example.com
KEYPAGE_TRUSTED_PROXIES=172.18.0.1
```

Apply the settings and check HTTPS.

```bash
docker compose up -d keypage
curl --fail https://keys.example.com/api/health
```

Look for `"status":"ok"`. If you get a certificate error with Caddy, check DNS and firewall rules, then run `docker compose -f ~/keypage-proxy/compose.yaml logs caddy`. If KeyPage returns 421, check the origin and current gateway.

KeyPage keeps `.env` during updates and rollbacks. Use versions that support `KEYPAGE_BIND` because older Compose files can publish 9090 on every interface. Keep the provider firewall rule in place and check the binding after each update or rollback. If Docker recreates the bridge with a different gateway, update `KEYPAGE_TRUSTED_PROXIES` and recreate the KeyPage container.

## 4. Claim your vault

From `~/keypage`, run `docker compose exec -T keypage cat /app/data/setup-token`. Visit `https://keys.example.com` in your browser. Enter the setup token and choose a master password. Save the downloaded recovery codes offline.

The token expires after 15 minutes. If it has expired, run `docker compose restart keypage` and read the new token.

## 5. Back up the data off the VPS

From `~/keypage`, run `bash scripts/backup.sh ~/keypage-backups`. It briefly stops KeyPage to make a consistent archive of `./data`. Copy the archive and its SHA-256 checksum file to encrypted storage outside the VPS. In the copied files' directory, verify the archive. Replace `<timestamp>` with the suffix printed by the script.

```bash
sed 's|  .*/|  |' keypage-data-<timestamp>.tar.gz.sha256 | sha256sum --check
```

Keep a private copy of `.env` with your backup so you can restore the VPS settings. See the [backup procedure](backups.md) for a restore drill.

## Private alternative with Tailscale

Five failed login attempts trigger a five-minute lockout for the whole vault by default. Anyone who can reach public KeyPage can trigger it. For private access, use Tailscale Serve in place of the public proxy and keep the public web ports closed.

Keep the loopback binding from step 2. Install and connect Tailscale on the VPS and your devices. Run `sudo tailscale serve --bg 9090` on the VPS. Use the HTTPS URL it prints as `KEYPAGE_PUBLIC_ORIGIN` and set `KEYPAGE_TRUSTED_PROXIES` to the gateway as in step 3. Apply the settings and claim the vault over that HTTPS URL from a device on your Tailscale network. [Tailscale Serve](https://tailscale.com/docs/features/tailscale-serve)
