import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import {
  DEFAULT_CLIPBOARD_CLEAR_SECONDS,
  DEFAULT_SESSION_IDLE_MINUTES,
  SESSION_IDLE_MINUTES_OPTIONS,
} from "@keypage/shared";

import { loadConfig } from "./config.js";

/**
 * Repo-wide consistency checks that replace prose rules in AGENTS.md and
 * CONTEXT.md. Each failure message names the file to edit.
 */

const repoRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../..",
);

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(path.join(repoRoot, dir), { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === "dist" || entry.name.startsWith(".")) {
      continue;
    }
    const rel = path.posix.join(dir, entry.name);
    if (entry.isDirectory()) walk(rel, out);
    else out.push(rel);
  }
  return out;
}

function read(rel: string): string {
  return fs.readFileSync(path.join(repoRoot, rel), "utf8");
}

const isTest = (f: string) => /\.test\.[cm]?[jt]sx?$/.test(f);
const sourceFiles = [...walk("apps"), ...walk("packages")].filter(
  (f) => /\.(ts|tsx)$/.test(f) && !isTest(f),
);
const markdownFiles = [
  ...fs.readdirSync(repoRoot).filter((f) => f.endsWith(".md")),
  ...walk("docs").filter((f) => f.endsWith(".md")),
];

function withoutShellComments(source: string): string {
  return source
    .split("\n")
    .filter((line) => !/^\s*#/.test(line))
    .join("\n");
}

function levenshtein(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0]!;
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = row[j]!;
      row[j] = Math.min(row[j]! + 1, row[j - 1]! + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return row[b.length]!;
}

const ENV_NAME = /\bKEYPAGE_[A-Z0-9]+(?:_[A-Z0-9]+)*\b/g;

function envNames(source: string): Set<string> {
  return new Set(source.match(ENV_NAME) ?? []);
}

describe("repo consistency", () => {
  it("only mentions KEYPAGE_* settings that code actually reads", () => {
    const scriptFiles = walk("scripts").filter((f) => /\.(sh|mjs)$/.test(f) && !isTest(f));
    const configFiles = [
      ...walk(".github/workflows").filter((f) => f.endsWith(".yml")),
      "Dockerfile",
      "docker-compose.yml",
      "docker-compose.build.yml",
      "docker-entrypoint.sh",
    ].filter((f) => fs.existsSync(path.join(repoRoot, f)));

    // A name counts as read when TypeScript, compose/Docker/CI config, or a
    // script's own variables use it. Docs, comments and printed hints do not.
    const known = new Set<string>();
    for (const file of sourceFiles) {
      for (const name of envNames(read(file))) known.add(name);
    }
    for (const file of configFiles) {
      for (const name of envNames(withoutShellComments(read(file)))) known.add(name);
    }
    for (const file of scriptFiles) {
      const source = read(file);
      for (const name of envNames(source)) {
        const used = new RegExp("\\$\\{?" + name + "\\b|^\\s*(export\\s+|local\\s+)?" + name + "=", "m");
        if (used.test(withoutShellComments(source)) && !file.endsWith(".mjs")) known.add(name);
      }
    }

    const problems: string[] = [];
    for (const file of [...markdownFiles, ".env.example", ...scriptFiles]) {
      for (const name of envNames(read(file))) {
        if (known.has(name)) continue;
        const closest = [...known].sort((a, b) => levenshtein(name, a) - levenshtein(name, b))[0];
        problems.push(file + " mentions " + name + ", which no code reads. Did you mean " + closest + "? Fix the name in " + file + ", or add the code that reads it.");
      }
    }
    assert.deepEqual(problems, [], problems.join("\n"));
  });

  it("only links to files that exist", () => {
    const problems: string[] = [];
    for (const file of markdownFiles) {
      const prose = read(file).replace(/^\s*```[\s\S]*?^\s*```/gm, "");
      for (const match of prose.matchAll(/\]\(([^)\s]+)\)/g)) {
        const target = match[1]!;
        if (/^([a-z][a-z0-9+.-]*:|#)/i.test(target)) continue;
        const resolved = path.join(path.dirname(file), decodeURI(target.split("#")[0]!));
        if (!fs.existsSync(path.join(repoRoot, resolved))) {
          problems.push(file + " links to " + target + ", but " + resolved + " does not exist. Fix the link or restore the file.");
        }
      }
    }
    assert.deepEqual(problems, [], problems.join("\n"));
  });

  it("documents crypto labels that exist in code", () => {
    const literals = new Set<string>();
    for (const file of sourceFiles) {
      for (const m of read(file).matchAll(/["'`](keypage:v\d+:[^"'`]*)["'`]/g)) {
        literals.add(m[1]!);
      }
    }
    const problems: string[] = [];
    for (const file of markdownFiles) {
      for (const m of read(file).matchAll(/`(keypage:v\d+:[^`\s]+)`/g)) {
        const label = m[1]!;
        const ok = [...literals].some((l) => l === label || (l.endsWith(":") && label.startsWith(l)));
        if (!ok) {
          problems.push(file + " documents " + label + ", which is not a label in packages/shared or apps/web. Update " + file + " to the label in code (changing a label breaks existing vaults).");
        }
      }
    }
    assert.deepEqual(problems, [], problems.join("\n"));
  });

  it("does not call KeyPage a password manager or secrets manager", () => {
    const files = [
      "README.md",
      "apps/web/index.html",
      ...markdownFiles.filter((f) => f.startsWith("docs/")),
      ...sourceFiles.filter((f) => f.startsWith("apps/web/")),
    ];
    const problems: string[] = [];
    for (const file of files) {
      const hit = /(?<!not an? )(password|secrets?) manager/i.exec(read(file));
      if (hit) {
        problems.push(file + ': says "' + hit[0] + '". KeyPage is an API key vault; write "API key vault" (or "not a ' + hit[0] + '").');
      }
    }
    assert.deepEqual(problems, [], problems.join("\n"));
  });

  it("keeps agent scratch files out of git", () => {
    const listed = spawnSync("git", ["ls-files"], { cwd: repoRoot, encoding: "utf8" });
    if (listed.status !== 0) return;
    const scratch = /^(\.cursor\/(?!rules\/)|\.agents\/|\.odw\/|docs\/(plans|agents|evidence)\/|skills-lock\.json$)/;
    const tracked = listed.stdout.split("\n").filter((f) => scratch.test(f));
    assert.deepEqual(
      tracked,
      [],
      "Scratch files are tracked: " + tracked.join(", ") + ". Run: git rm --cached <path> (only .cursor/rules/ belongs in git).",
    );
  });

  it("pins the image in docker-compose.override.yml on every start path", () => {
    // A plain docker compose up -d reads the override file, so any script that
    // starts a different image must rewrite it or the old version comes back.
    const problems: string[] = [];
    for (const script of ["scripts/install.sh", "scripts/update.sh", "scripts/rollback.sh"]) {
      const code = withoutShellComments(read(script));
      if (!/write_image_override\s+"?keypage:local"?/.test(code)) {
        problems.push(script + ": the KEYPAGE_BUILD_LOCAL path must call write_image_override keypage:local.");
      }
      if (!/write_image_override\s+"?\$\{?(candidate_digest|image_digest|image_ref)\}?"?/.test(code)) {
        problems.push(script + ": the published-image path must call write_image_override with the image digest.");
      }
      const helper = code.match(/write_image_override\(\)\s*\{[\s\S]*?\n\}/)?.[0] ?? "";
      if (!helper.includes("docker-compose.override.yml")) {
        problems.push(script + ": write_image_override must write docker-compose.override.yml.");
      }
    }
    assert.deepEqual(problems, [], problems.join("\n"));
  });

  it("keeps internal ticket references and private network details out of the repo", () => {
    const listed = spawnSync("git", ["ls-files", "-z"], { cwd: repoRoot, encoding: "utf8" });
    if (listed.status !== 0) return;

    // Tracker IDs are a known team key (SAA, DEZ) followed by a number. Matching only
    // known keys keeps look-alikes such as SHA-256, UTF-8, AES-256, SPDX-2.3 and
    // recovery-code samples such as ABCDE-12345 out of the results.
    const rules: { pattern: RegExp; problem: string }[] = [
      {
        pattern: /\b(?:SAA|DEZ)-\d+\b/g,
        problem: "cites an internal ticket. Describe the reason instead of citing the ticket.",
      },
      {
        pattern: /\b(?:linear\.app|atlassian\.net)\b/gi,
        problem: "links to a private issue tracker. Describe the reason instead of citing the ticket.",
      },
      {
        pattern: /\b(?:[a-z0-9-]+\.)*dezignerdrugz[a-z0-9-]*\.[a-z]{2,}\b|\bdezignerdrugz\d+\b|\bsrv\d+\.hstgr\.cloud\b|\b(?!example\.)[a-z0-9-]+\.ts\.net\b/gi,
        problem: "names a private machine or tailnet host. Use a generic placeholder such as keypage.example.com.",
      },
      {
        pattern: /\/(?:home|Users)\/(?!runner\/)[A-Za-z0-9._-]+/g,
        problem: "contains a personal home path. Use ~ or a placeholder path instead.",
      },
      {
        pattern: /\b(?:10(?:\.\d{1,3}){3}|192\.168(?:\.\d{1,3}){2}|172\.(?:1[6-9]|2\d|3[01])(?:\.\d{1,3}){2}|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])(?:\.\d{1,3}){2})\b(?!\.x)/g,
        problem: "contains a private network address. Use a documentation address (192.0.2.x, 198.51.100.x, 203.0.113.x) unless it is a generic example.",
      },
    ];
    // Generic example addresses already used in docs and tests: the Docker bridge
    // range and gateway in docs/vps.md, and the example proxy range in .env.example.
    const examplePrivateIps = new Set(["10.0.0.0", "172.16.0.0", "172.18.0.1"]);

    const problems: string[] = [];
    for (const file of listed.stdout.split("\0").filter(Boolean)) {
      const full = path.join(repoRoot, file);
      if (!fs.existsSync(full)) continue;
      const buf = fs.readFileSync(full);
      if (buf.subarray(0, 8000).includes(0)) continue;
      buf.toString("utf8").split("\n").forEach((line, i) => {
        for (const rule of rules) {
          for (const m of line.matchAll(rule.pattern)) {
            if (examplePrivateIps.has(m[0])) continue;
            problems.push(file + ":" + (i + 1) + ' "' + m[0] + '" ' + rule.problem);
          }
        }
      });
    }
    assert.deepEqual(problems, [], problems.join("\n"));
  });

  describe(".env.example", () => {
    function activeEnv(): Record<string, string> {
      const out: Record<string, string> = {};
      for (const line of read(".env.example").split("\n")) {
        const m = /^([A-Z_]+)=(.*)$/.exec(line);
        if (m) out[m[1]!] = m[2]!;
      }
      return out;
    }

    it("lists the same defaults the server uses", () => {
      const saved = { ...process.env };
      for (const key of Object.keys(process.env)) {
        if (key.startsWith("KEYPAGE_")) delete process.env[key];
      }
      let config: ReturnType<typeof loadConfig>;
      try {
        config = loadConfig();
      } finally {
        process.env = saved;
      }
      const expected: Record<string, string> = {
        KEYPAGE_SESSION_ABSOLUTE_HOURS: String(config.sessionAbsoluteHours),
        KEYPAGE_CLIPBOARD_CLEAR_SECONDS: String(DEFAULT_CLIPBOARD_CLEAR_SECONDS),
        KEYPAGE_LOGIN_MAX_ATTEMPTS: String(config.loginMaxAttempts),
        KEYPAGE_LOGIN_LOCKOUT_MINUTES: String(config.loginLockoutMinutes),
        KEYPAGE_REQUIRE_HTTPS_SETUP: String(config.requireHttpsSetup),
        KEYPAGE_ALLOW_INSECURE_LOCAL_SETUP: String(config.allowInsecureLocalSetup),
        KEYPAGE_SETUP_TOKEN_TTL_MINUTES: String(config.setupTokenTtlMinutes),
      };
      const env = activeEnv();
      const problems = Object.entries(expected)
        .filter(([name, value]) => env[name] !== value)
        .map(([name, value]) => ".env.example has " + name + "=" + env[name] + " but the server default is " + value + ". Set it to " + name + "=" + value + " in .env.example.");
      assert.deepEqual(problems, [], problems.join("\n"));
    });

    it("describes the session idle timeout as the server does", () => {
      const example = read(".env.example");
      const options = SESSION_IDLE_MINUTES_OPTIONS.join(", ");
      assert.ok(
        example.includes("# KEYPAGE_SESSION_IDLE_MINUTES=" + DEFAULT_SESSION_IDLE_MINUTES),
        ".env.example must show # KEYPAGE_SESSION_IDLE_MINUTES=" + DEFAULT_SESSION_IDLE_MINUTES + " (DEFAULT_SESSION_IDLE_MINUTES in packages/shared).",
      );
      assert.ok(
        example.includes("options: " + options + ")"),
        ".env.example must say (Settings options: " + options + ") to match SESSION_IDLE_MINUTES_OPTIONS in packages/shared.",
      );
    });
  });
});
