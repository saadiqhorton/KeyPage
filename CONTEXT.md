# KeyPage — Context

Self-hosted, single-user API key vault. Each deployment serves one person; the code is public so others can self-host. Operator docs: `README.md`, `docs/`. Design rationale: `docs/adr/`.

## Glossary

| Term | Definition |
|------|-----------|
| Master Password | The single password entered on login. The browser stretches it into the keys below. |
| Service | The third-party provider that issued an API key. Known ones come from the Service Catalog; anything else is a Custom entry. |
| Service Catalog | Predefined providers (stable IDs, display names, icons/colors) used when creating or displaying a Key Entry. |
| Key Entry | A stored record: an encrypted API key plus label, service, description, tags, timestamps. |
| Provider Integration | Future: the server talks to a Service to refresh or rotate stored keys. Needs a separate server-held credential model (ADR 0001). |
| Activity Event | A recorded action on a Key Entry (created, edited, deleted, revealed, copied). Never contains plaintext secrets. |

**Terminology:** use Master Password, Key Entry, API Key, and Service Catalog consistently. Avoid "credential", "secret", and "password entry" unless the context is encryption.

## Security Model

- The Master Password, `encryptionKey`, and `authKey` never leave the browser. The server stores ciphertext, metadata, and SCRAM-style `storedKey` digests. Login and sensitive mutations use a one-time challenge plus client proof, so this holds even on LAN HTTP.
- Key Entry writes (create, import, update, delete) require a single-use challenge proof bound to the challenge, HTTP method, API path, and SHA-256 of the effective JSON body. A session cookie alone cannot mutate ciphertext, and a captured proof cannot be replayed or moved to another payload. Read and reveal/copy activity paths stay session-only because they do not replace or destroy ciphertext. The proof key lives only in the in-memory session-key store and is cleared with the encryption key.
- Key version pinning: every client-authored Key Entry write declares the vault key version its ciphertext was made under, and the server rejects a mismatch with `key_version_mismatch` (409). Session cookies are shared across tabs but the encryption key is per-tab, so revoking sessions on rotation cannot stop a stale tab from storing ciphertext that can never decrypt. Recovery-code regeneration is pinned the same way because its envelopes wrap the master key.
- Legacy-vault migration: if `auth_stored_key` is null, `GET /status` reports `proofReady: false` and the UI requires an unused recovery code. Recovery re-encrypts in the browser and never transmits `authKeyB64`.
- Recovery reset: a proof-ready vault (`recovery_stored_key` set) requires a masterKey client proof bound to the claim nonce. A pre-migration open ticket (`challenge_nonce` null) or a vault with no `recovery_stored_key` may finish with the ticket alone so a burned recovery code is not stranded; reset then writes both stored keys.
- Changing the Master Password revokes other sessions server-side.
- All four recovery-code mint paths (setup, recovery, password change, regeneration) park the new codes in VaultProvider wizard state, and every route redirects to `/recovery-codes` until the user acknowledges them, so a lock, back navigation, or remount cannot drop the only copy.
- Clipboard copy needs a secure context (HTTPS or localhost). On LAN HTTP, Copy fails closed and never puts plaintext in the DOM.
- First-boot claim requires a server-minted token written to `<dataDir>/setup-token` (`0600`) and deleted after setup. Keep the plaintext token out of stdout and logs, and do not add a setup-token probe endpoint (SAA-174, SAA-217).
- With `KEYPAGE_REQUIRE_HTTPS_SETUP=true` (default), Fastify must see HTTPS for `POST /setup`. It honors `X-Forwarded-Proto` only from peers in `KEYPAGE_TRUSTED_PROXIES`. The emergency `KEYPAGE_ALLOW_INSECURE_LOCAL_SETUP=true` requires a direct loopback TCP peer; a request to Docker's published port can appear to come from the bridge gateway, even from the server itself.
- Keep port `9090` off the public internet when a proxy fronts KeyPage; see [Run KeyPage on a VPS](docs/vps.md). KeyPage serves plain HTTP; TLS belongs to the front end.

## Product decisions (v1)

- Dark-only theme: obsidian backgrounds, brass accents. Design tokens are guidance, not a frozen palette. Fonts are self-hosted via fontsource (no external CDN).
- Desktop-first (1024px+). Mobile gets a basic stacked fallback; proper mobile layout is deferred.
- Empty vault shows a guided "Add your first API key" state with no suggested-provider cards.
- Activity events are stored but have no history UI yet.
- Backup import merges by entry ID and skips duplicates. A plain-text export may come later.
- Future: bulk select for batch operations; key expiration, refresh token, and provider-specific config to support Provider Integrations.

## Verification Preference

For v1, prefer manual verification (run the app, click through flows) over large automated suites. Add a small automated check only when a pure-function unit test is clearly cheaper than repeating the same manual step (for example a crypto helper with fixed vectors).
