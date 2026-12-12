# Run KeyPage on a VPS

Run KeyPage in Docker and use an HTTPS address in your browser. KeyPage serves
HTTP on port 9090 and requires HTTPS for first-time setup by default.

## What you need

- A Linux server you can reach by SSH, with Git, Docker, and Docker Compose v2.
- For public access, a hostname that points to your server. Caddy runs on the
  server and gets an HTTPS certificate automatically.
- For private access, a Tailscale network (tailnet) that includes the server
  and the devices you use to open KeyPage. Tailscale Serve provides HTTPS.

Choose one option below. Use your own hostname, Docker gateway address, and
install directory in the examples. The commands assume the default install
directory, `~/keypage`.

## 0. Install KeyPage

SSH into the server and run the normal installer. It starts KeyPage on all
network interfaces for a moment, so do step 1 right away and do not open the
setup screen yet. See the [README](../README.md#quick-start-docker) for
installer details.

```bash
curl -fsSL https://raw.githubusercontent.com/saadiqhorton/KeyPage/main/scripts/install.sh | bash
```

## 1. Bind port 9090 to localhost

Open `~/keypage/.env` in a text editor and add or uncomment this line.

```dotenv
KEYPAGE_BIND_ADDRESS=127.0.0.1
```

Apply the change from the install directory.

```bash
cd ~/keypage
docker compose up -d
```

Port 9090 is now published on the server's IPv4 loopback address. The HTTPS
service on the server can reach it at `127.0.0.1:9090`.

## 2. Find the Docker gateway IP

When Caddy or Tailscale Serve connects to that port, KeyPage sees the Docker
bridge gateway as the TCP peer. Look up the gateway on the server.

```bash
docker network inspect keypage_default --format '{{(index .IPAM.Config 0).Gateway}}'
```

The address is usually something like `172.18.0.1`. Use the address the command
prints with a `/32` suffix. That trusts one IPv4 address. Avoid trusting the
whole Docker subnet. The default Compose project is `keypage`. If you changed
the project name, inspect `<project>_default` instead.

## 3. Set up HTTPS

### Option 1. Public HTTPS with Caddy

1. Create an A record for `keypage.example.com` that points to the server's
   public IPv4 address. Add an AAAA record if the server also accepts public
   IPv6 traffic. A hostname your server provider assigns also works if it
   resolves to your server.
2. Allow inbound TCP ports 80 and 443 in the server and provider firewalls.
   Keep SSH access and leave other inbound ports closed.
3. Install Caddy on the server. Follow the instructions for your operating
   system. [Caddy installation guide](https://caddyserver.com/docs/install)
4. Add this block to your Caddyfile. Replace `keypage.example.com` with your
   hostname. On a typical Linux package install, the file is
   `/etc/caddy/Caddyfile`.

   ```caddyfile
   keypage.example.com {
       reverse_proxy 127.0.0.1:9090
   }
   ```

5. Reload Caddy. For a systemd package install, run `sudo systemctl reload caddy`.
   Caddy gets the certificate once the hostname resolves and the server is reachable.
6. Add these lines to `~/keypage/.env`. Use your hostname and the gateway from
   step 2.

   ```dotenv
   KEYPAGE_PUBLIC_ORIGIN=https://keypage.example.com
   KEYPAGE_TRUSTED_PROXIES=172.18.0.1/32
   ```

### Option 2. Private HTTPS with Tailscale Serve

1. Install Tailscale on the server and join your tailnet. [Tailscale installation guide](https://tailscale.com/docs/install)
2. In the DNS page of the Tailscale admin console, enable MagicDNS and HTTPS
   Certificates. [Tailscale HTTPS setup](https://tailscale.com/docs/how-to/set-up-https-certificates)
3. Keep `KEYPAGE_BIND_ADDRESS=127.0.0.1` in `.env`. Run Serve on the server.
   Use `sudo` if Tailscale prompts for it.

   ```bash
   tailscale serve --bg 9090
   tailscale serve status
   ```

4. Copy the HTTPS address shown by Serve into `~/keypage/.env`. Use the gateway
   from step 2 for the trusted proxy.

   ```dotenv
   KEYPAGE_PUBLIC_ORIGIN=https://<machine>.<tailnet>.ts.net
   KEYPAGE_TRUSTED_PROXIES=172.18.0.1/32
   ```

Serve is private to your tailnet and requires no public inbound ports for
KeyPage. Open the address from a device connected to the tailnet that has
permission to reach the server. [Tailscale Serve command reference](https://tailscale.com/docs/reference/tailscale-cli/serve)

Serve is the recommended way. You could instead set `KEYPAGE_BIND_ADDRESS` to
the server's `100.x` Tailscale IP, but then you would be using plain HTTP, and
first-time setup would be refused. This guide does not cover that.

Tailscale's own docs don't spell out whether Serve adds the `X-Forwarded-Proto`
header that KeyPage uses to see that the connection is HTTPS, so this part
is untested. If setup still says HTTPS is required after the steps above, see
Troubleshooting.

## 4. Apply the settings and set up the vault

Use a public origin that contains only the scheme, hostname, and port if
needed. Leave out the path and trailing slash. Recreate the container to load
the edited `.env`, then read the setup token on the server.

```bash
cd ~/keypage
docker compose up -d
cat data/setup-token
```

Open your HTTPS address. Paste the token into the setup screen, choose a
Master Password, and save the recovery codes offline. The token expires after
15 minutes. If it expires before you claim the vault, run
`docker compose restart keypage` and read the file again.

## Firewall basics

Docker-published ports can bypass inbound rules in ufw and firewalld. Keep
`KEYPAGE_BIND_ADDRESS=127.0.0.1` to restrict port 9090 to the server.

If you use ufw, allow SSH before enabling a default deny policy so you keep
access to the server. `OpenSSH` assumes the standard SSH port. If you use a
different port, allow that port instead. For the Caddy option, allow web traffic
with `sudo ufw allow 80/tcp` and `sudo ufw allow 443/tcp`. Serve needs neither
public web port.

```bash
sudo ufw allow OpenSSH
sudo ufw default deny incoming
sudo ufw enable
```

From another machine, use the server's public IP to check that port 9090 is
unreachable. If the server has public IPv4 and IPv6, check both. Put an IPv6
address in square brackets in the URL.

```bash
curl --max-time 5 http://<server-ip>:9090/api/health
```

Replace `<server-ip>` before running the command. Expect a connection error or
timeout. Any HTTP response means the port is reachable.

## Troubleshooting

- **421 Misdirected Request.** The request's hostname or protocol differs from
  `KEYPAGE_PUBLIC_ORIGIN`. Open the exact HTTPS address you configured. Check
  that the proxy passes the browser hostname and the HTTPS protocol to KeyPage.
- **Setup says HTTPS is required.** Make sure the proxy sends
  `X-Forwarded-Proto: https` and that `KEYPAGE_TRUSTED_PROXIES` contains the
  current gateway IP with `/32`. The emergency HTTP override requires an
  actual loopback TCP peer. It is unreliable with Docker's published port
  because even a server-local request can arrive from the bridge gateway.
- **Setup still says HTTPS is required with Tailscale Serve.** If the gateway
  address is right and the origin matches, Serve may not be sending the
  `X-Forwarded-Proto` header. Use Caddy (Option 1) instead, or open an issue
  with your Tailscale version.
- **The proxy stopped working after Docker changes.** Docker may reuse the
  gateway after `docker compose down` and `docker compose up -d`, but a
  recreated network can get a new address. Repeat step 2 and update `.env` if
  the address changed. Apply the change with `docker compose up -d`.

## Updates and backups

Run `cd ~/keypage && bash scripts/update.sh` to update KeyPage. The updater keeps
your `.env`. Before updating, make and verify a backup stored off the server.
See [Back up and restore KeyPage](backups.md).
