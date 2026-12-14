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
    const port = DEFAULT_LISTEN_PORT;
    const host = DEFAULT_LISTEN_HOST.replaceAll(".", "\\.");
    const bind = "$" + "{KEYPAGE_BIND:-}";
    const read = (file: string) => fs.readFileSync(path.join(repoRoot, file), "utf8");
    const line = (text: string) => new RegExp("^" + text + "$", "m");
    // Each entry fails with the file to edit; DEFAULT_LISTEN_PORT in
    // packages/shared/src/app.ts is the source of truth.
    const sites: Array<[file: string, present: (source: string) => boolean, expected: string]> = [
      [".env.example", (src) => line("PORT=" + port).test(src), "PORT=" + port],
      ["docker-compose.yml", (src) => src.includes('"' + bind + ":" + port + ":" + port + '"'), '"' + bind + ":" + port + ":" + port + '"'],
      ["Dockerfile", (src) => new RegExp("\\bPORT=" + port + "\\b").test(src), "ENV PORT=" + port],
      ["Dockerfile", (src) => new RegExp("\\bHOST=" + host + "\\b").test(src), "ENV HOST=" + DEFAULT_LISTEN_HOST],
      ["Dockerfile", (src) => src.includes("EXPOSE $" + "{PORT}"), "EXPOSE $" + "{PORT}"],
      ["scripts/install.sh", (src) => line("DEFAULT_LISTEN_PORT=" + port).test(src), "DEFAULT_LISTEN_PORT=" + port],
      ["scripts/update.sh", (src) => line("DEFAULT_LISTEN_PORT=" + port).test(src), "DEFAULT_LISTEN_PORT=" + port],
      ["scripts/ci-docker-smoke.sh", (src) => line("DEFAULT_LISTEN_PORT=" + port).test(src), "DEFAULT_LISTEN_PORT=" + port],
      ["scripts/ci-docker-smoke.sh", (src) => line("HEALTH_STATUS_OK=" + HEALTH_STATUS_OK).test(src), "HEALTH_STATUS_OK=" + HEALTH_STATUS_OK],
      // update.sh runs under curl | bash and rollback.sh may source the probe
      // before the checkout declares a port, so the probe keeps a fallback literal.
      ["scripts/lib/health-probe.sh", (src) => new RegExp("\\bDEFAULT_LISTEN_PORT:-" + port + "\\b").test(src), "DEFAULT_LISTEN_PORT:-" + port],
    ];
    const problems = sites
      .filter(([file, present]) => !present(read(file)))
      .map(
        ([file, , expected]) =>
          file + " must contain " + expected + " to match packages/shared (DEFAULT_LISTEN_PORT, DEFAULT_LISTEN_HOST, HEALTH_STATUS_OK). Edit " + file + ", or change the constant and every site listed in this test together.",
      );
    assert.deepEqual(problems, [], problems.join("\n"));
  });
});
