import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import {
  API_BASE,
  API_NOT_FOUND_ERROR,
  APP_NAME,
  APP_TAGLINE,
  DEFAULT_LISTEN_HOST,
  DEFAULT_LISTEN_PORT,
} from "./app.js";
import { HEALTH_STATUS_OK } from "./health.js";

const repoRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../..",
);

describe("app constants", () => {
  it("exports product metadata", () => {
    assert.equal(APP_NAME, "KeyPage");
    assert.equal(APP_TAGLINE, "Self-hosted API key vault");
    assert.equal(API_BASE, "/api");
    assert.equal(DEFAULT_LISTEN_PORT, 9090);
    assert.equal(DEFAULT_LISTEN_HOST, "0.0.0.0");
    assert.equal(API_NOT_FOUND_ERROR, "Not Found");
    assert.equal(HEALTH_STATUS_OK, "ok");
  });

  it("keeps one shared health resolver across the shell scripts", () => {
    const scripts = ["install.sh", "update.sh", "rollback.sh"].map((name) =>
      fs.readFileSync(path.join(repoRoot, "scripts", name), "utf8"),
    );
    const privateResolvers = scripts.flatMap((source) =>
      source.match(/^(?:resolve_health_url|wait_for_health)\(\)\s*\{/gm) ?? [],
    );
    const sharedResolvers = fs
      .readFileSync(path.join(repoRoot, "scripts/lib/health-probe.sh"), "utf8")
      .match(/^keypage_resolve_health_urls\(\)\s*\{/gm) ?? [];

    assert.deepEqual(privateResolvers, []);
    assert.equal(sharedResolvers.length, 1);
  });

  it("keeps packaging listen-port defaults aligned with DEFAULT_LISTEN_PORT", () => {
    const envExample = fs.readFileSync(path.join(repoRoot, ".env.example"), "utf8");
    assert.match(envExample, new RegExp(`^PORT=${DEFAULT_LISTEN_PORT}$`, "m"));
    assert.doesNotMatch(envExample, /^\s*KEYPAGE_BIND_ADDRESS=/m);

    const compose = fs.readFileSync(
      path.join(repoRoot, "docker-compose.yml"),
      "utf8",
    );
    assert.match(
      compose,
      new RegExp(
        `["']\\$\\{KEYPAGE_BIND_ADDRESS:-\\}:${DEFAULT_LISTEN_PORT}:${DEFAULT_LISTEN_PORT}["']`,
      ),
    );

    const dockerfile = fs.readFileSync(path.join(repoRoot, "Dockerfile"), "utf8");
    assert.match(dockerfile, new RegExp(`\\bPORT=${DEFAULT_LISTEN_PORT}\\b`));
    assert.match(
      dockerfile,
      new RegExp(`\\bHOST=${DEFAULT_LISTEN_HOST.replaceAll(".", "\\.")}\\b`),
    );
    assert.match(dockerfile, /EXPOSE \$\{PORT\}/);

    const install = fs.readFileSync(
      path.join(repoRoot, "scripts/install.sh"),
      "utf8",
    );
    assert.match(
      install,
      new RegExp(`^DEFAULT_LISTEN_PORT=${DEFAULT_LISTEN_PORT}$`, "m"),
    );

    const smoke = fs.readFileSync(
      path.join(repoRoot, "scripts/ci-docker-smoke.sh"),
      "utf8",
    );
    assert.match(
      smoke,
      new RegExp(`^DEFAULT_LISTEN_PORT=${DEFAULT_LISTEN_PORT}$`, "m"),
    );
    assert.match(smoke, new RegExp(`^HEALTH_STATUS_OK=${HEALTH_STATUS_OK}$`, "m"));

    const update = fs.readFileSync(
      path.join(repoRoot, "scripts/update.sh"),
      "utf8",
    );
    assert.match(
      update,
      new RegExp(`^DEFAULT_LISTEN_PORT=${DEFAULT_LISTEN_PORT}$`, "m"),
    );

    // The shared health probe carries the same port as a fallback literal:
    // update.sh runs under `curl | bash`, and rollback.sh may source it before
    // the checkout declares one. Pin it here so the "one source of truth"
    // claim cannot quietly become a fifth copy that drifts.
    const healthProbe = fs.readFileSync(
      path.join(repoRoot, "scripts/lib/health-probe.sh"),
      "utf8",
    );
    assert.match(
      healthProbe,
      new RegExp(`\\bDEFAULT_LISTEN_PORT:-${DEFAULT_LISTEN_PORT}\\b`),
    );
  });
});
