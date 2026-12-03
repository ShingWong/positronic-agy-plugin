// =====================================================================
// Project Positronic — Polytemporal Cognitive Engram Memory Substrate
// Copyright (C) 2026 Shing Wong. All Rights Reserved.
// =====================================================================
// This program is DUAL-LICENSED. You may redistribute and/or modify it
// under the terms of the GNU Affero General Public License as published by the
// Free Software Foundation, either version 3 of the License, or (at your
// option) any later version.
//
// Alternatively, commercial entities, multi-tenant instances, and Managed
// Service Providers (MSPs) may utilize this program under a separate,
// proprietary Commercial License Waiver issued directly by the copyright
// holder, completely exempt from the network-use copyleft restrictions of
// the AGPLv3 Section 13.
//
// This program is distributed in the hope that it will be useful, but
// WITHOUT ANY WARRANTY; without even the implied warranty of
// MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the GNU
// Affero General Public License for more details.
//
// You should have received a copy of the GNU Affero General Public License
// along with this program. If not, see <https://gnu.org>.
// =====================================================================

import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  LIVE_INGEST_CHAR_CAP,
  parsePaiJson,
  resolvePython,
  runPai,
  runPaiJson,
  truncateForIngest,
} from "../src/lib/pai.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "positronic-agy-pai-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("resolvePython", () => {
  it("prefers POSITRONIC_PYTHON over venv and system python3", () => {
    const resolved = resolvePython({
      env: { POSITRONIC_PYTHON: "/custom-env/bin/python3" },
      homeDir: "/home/example",
      isExecutable: () => true,
    });
    expect(resolved).toBe("/custom-env/bin/python3");
  });

  it("uses ~/.local/share/positronic/venv/bin/python3 when executable and env var unset", () => {
    const homeDir = "/home/example";
    const expectedVenv = path.join(homeDir, ".local", "share", "positronic", "venv", "bin", "python3");
    const resolved = resolvePython({
      env: {},
      homeDir,
      isExecutable: (candidate) => candidate === expectedVenv,
    });
    expect(resolved).toBe(expectedVenv);
  });

  it("falls back to python3 when env var is unset and venv python is absent", () => {
    const resolved = resolvePython({
      env: { POSITRONIC_PYTHON: "   " },
      homeDir: "/home/example",
      isExecutable: () => false,
    });
    expect(resolved).toBe("python3");
  });
});

describe("truncateForIngest", () => {
  it("trims whitespace and caps text at 4000 chars", () => {
    expect(truncateForIngest("  hello world  ")).toBe("hello world");
    const long = "a".repeat(LIVE_INGEST_CHAR_CAP + 500);
    expect(truncateForIngest(long)).toHaveLength(LIVE_INGEST_CHAR_CAP);
  });
});

describe("parsePaiJson", () => {
  it("parses direct JSON and tolerates leading diagnostic lines", () => {
    expect(parsePaiJson('{"ok":true,"count":3}')).toEqual({ ok: true, count: 3 });
    const noisy = "recall: brain demo skipped\n{\n  \"results\": [],\n  \"total\": 0\n}\n";
    expect(parsePaiJson(noisy)).toEqual({ results: [], total: 0 });
    expect(parsePaiJson("not json at all")).toBeNull();
    expect(parsePaiJson("")).toBeNull();
  });
});

describe("runPai / runPaiJson", () => {
  it("fails open when python binary does not exist", () => {
    const res = runPai(["info", "--json"], { pythonBin: "/nonexistent/positronic-python" });
    expect(res.ok).toBe(false);
    expect(res.error).toBeTruthy();
  });

  it("invokes resolved python with -m positronic_ai and parses JSON output", () => {
    const dir = makeTempDir();
    const fakePython = path.join(dir, "fake-python.sh");
    writeFileSync(
      fakePython,
      "#!/usr/bin/env bash\nprintf '{\"ok\":true,\"argv\":\"%s\"}\\n' \"$*\"\n",
      "utf-8",
    );
    chmodSync(fakePython, 0o755);

    const res = runPaiJson<{ ok: boolean; argv: string }>(["info", "--json"], {
      pythonBin: fakePython,
      cwd: dir,
    });
    expect(res.ok).toBe(true);
    expect(res.data).toEqual({ ok: true, argv: "-m positronic_ai info --json" });
  });
});
