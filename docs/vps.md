# Install KeyPage on a VPS

Run these commands over SSH on any Linux VPS. Replace `keypage.example.com` with your own hostname throughout. A hostname your provider assigns to the server also works, as long as it resolves to the server.

KeyPage speaks plain HTTP on port 9090 and refuses first-time setup unless the browser reached it over HTTPS. So the plan is: keep 9090 reachable only from the server itself, and put an HTTPS front end (Caddy, or Tailscale Serve for private use) in front of it.

## 1. Prepare the VPS

1. Install Git, curl, Docker Engine 28 or newer, and the Docker Compose plugin. Follow the Docker Engine instructions for your Linux distribution. [Docker installation guide](https://docs.docker.com/engine/install/)
2. Check that `docker info` and `docker compose version` work from your SSH account.
3. In your provider's firewall (and `ufw`, if you use it), keep SSH open and allow TCP ports 80 and 443. Do not open 9090. **Docker bypasses `ufw` and `firewalld` rules for ports it publishes**, so a firewall rule alone is not enough. Step 2 binds 9090 to the server itself, which is the real protection.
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
keypage.example.com {
    reverse_proxy 127.0.0.1:9090
}
EOF
docker compose up -d
```

### Tell KeyPage which proxy to trust

KeyPage only believes the proxy's `X-Forwarded-Proto: https` header when the connection comes from an address listed in `KEYPAGE_TRUSTED_PROXIES`. Without that, setup is refused as "HTTPS required".

Which address does KeyPage see? Caddy above uses host networking, but KeyPage itself does not: it stays on Docker's bridge network. Caddy (or Tailscale Serve, or a Caddy installed directly on the host) connects to `127.0.0.1:9090`, which is Docker's published port, and Docker forwards that connection into the container from the bridge **gateway** address, not from loopback. (The repo's own health-check notes in `scripts/lib/health-probe.sh` describe the same thing.) So trust the gateway, as one single address:

```bash
cd ~/keypage
docker inspect --format '{{range .NetworkSettings.Networks}}{{.Gateway}}{{end}}' keypage
```

Add these lines to `~/keypage/.env`. Replace `172.18.0.1` with the gateway you just printed. Never trust a whole range such as `172.16.0.0/12`.

```dotenv
KEYPAGE_PUBLIC_ORIGIN=https://keypage.example.com
KEYPAGE_TRUSTED_PROXIES=172.18.0.1
```

Loopback (`127.0.0.1`) only applies if KeyPage itself runs with host networking, which this guide does not use. A proxy running in a container on the same Docker network as KeyPage would be seen at that container's address instead.

Apply the settings and check HTTPS.

```bash
docker compose up -d keypage
curl --fail https://keypage.example.com/api/health
```

Look for `"status":"ok"`.

## 4. Claim your vault

From `~/keypage`, run `docker compose exec -T keypage cat /app/data/setup-token`. Visit `https://keypage.example.com` in your browser. Enter the setup token and choose a master password. Save the downloaded recovery codes offline.

The token expires after 15 minutes. If it has expired, run `docker compose restart keypage` and read the new token.

## 5. Check that port 9090 is closed

From a different computer (not the VPS), use the server's public IP. If the server has IPv6, check that address too, with the IPv6 address in square brackets.

```bash
curl --max-time 5 http://<server-ip>:9090/api/health
```

You should get a connection error or a timeout. Any HTTP response means 9090 is still reachable: recheck `KEYPAGE_BIND` and run `docker compose up -d`. Repeat this check after every update or rollback.

## 6. Back up the data off the VPS

From `~/keypage`, run `bash scripts/backup.sh ~/keypage-backups`. It briefly stops KeyPage to make a consistent archive of `./data`. Copy the archive and its SHA-256 checksum file to encrypted storage outside the VPS. In the copied files' directory, verify the archive. Replace `<timestamp>` with the suffix printed by the script.

```bash
sed 's|  .*/|  |' keypage-data-<timestamp>.tar.gz.sha256 | sha256sum --check
```

Keep a private copy of `.env` with your backup so you can restore the VPS settings. See the [backup procedure](backups.md) for a restore drill.

## Private alternative with Tailscale

Five failed login attempts trigger a five-minute lockout for the whole vault by default. Anyone who can reach public KeyPage can trigger it. For private access, use Tailscale Serve in place of the public proxy and keep the public web ports closed.

1. Keep the loopback binding from step 2. Install Tailscale on the VPS and your devices. [Tailscale install](https://tailscale.com/docs/install)
2. In the Tailscale admin console, turn on MagicDNS and HTTPS certificates. [Tailscale HTTPS setup](https://tailscale.com/docs/how-to/set-up-https-certificates)
3. On the VPS, run `sudo tailscale serve --bg 9090`, then `tailscale serve status` to see the HTTPS URL. [Tailscale Serve](https://tailscale.com/docs/features/tailscale-serve)
4. Set that URL as `KEYPAGE_PUBLIC_ORIGIN` and set `KEYPAGE_TRUSTED_PROXIES` to the gateway, as in step 3. Run `docker compose up -d keypage`.
5. Claim the vault over that HTTPS URL from a device on your tailnet.

Caveat: Serve sets `X-Forwarded-Proto: https` and `X-Forwarded-For` itself (Tailscale added this in mid-2023), and discards any `Forwarded` or `X-Forwarded-*` headers the client sent, so a proxy added in front cannot be spoofed by the browser. It reaches `127.0.0.1:9090`, so the trusted-proxy address is still Docker's bridge gateway from step 3. This path has not been run end to end here; if setup still says HTTPS is required with the gateway and origin both correct, use Caddy instead.

## Troubleshooting

- **421 Misdirected Request.** The address in the browser doesn't match `KEYPAGE_PUBLIC_ORIGIN` (scheme and host must match exactly, no path or trailing slash), or the proxy isn't passing the original Host. Open the exact HTTPS address you configured.
- **Setup says HTTPS is required.** `KEYPAGE_TRUSTED_PROXIES` doesn't contain the address KeyPage sees, or the proxy isn't sending `X-Forwarded-Proto: https`. Re-run the gateway command from step 3. KeyPage's emergency HTTP override (`KEYPAGE_ALLOW_INSECURE_LOCAL_SETUP`) needs a true loopback connection and doesn't work through Docker's published port.
- **Certificate error from Caddy.** Check DNS and that ports 80 and 443 are open, then run `docker compose -f ~/keypage-proxy/compose.yaml logs caddy`.
- **It worked, then stopped.** If Docker recreated the bridge network, the gateway may have changed. Rerun the gateway command, update `KEYPAGE_TRUSTED_PROXIES`, and run `docker compose up -d keypage`.

## Updates

KeyPage keeps `.env` during updates and rollbacks. Use versions that support `KEYPAGE_BIND`, because older Compose files publish 9090 on every interface. Keep the provider firewall rule in place and repeat step 5 after each update or rollback.

From `~/keypage`, run `bash scripts/update.sh` to fetch the newest release tag and restart on it; `bash scripts/rollback.sh` returns to the previous image. Both verify health before reporting success, and neither replaces `./data` or `.env`. They also pin the exact image they started in `docker-compose.override.yml`, so a later `docker compose up -d` (for example after editing `.env`) restarts the same version instead of pulling a newer or older one. Don't edit that file by hand; run the update or rollback script to change versions. See [Updates](../README.md#updates) for what the updater does and when it refuses to touch a running install.
