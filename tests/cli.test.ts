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

import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const CLI_DIST = path.resolve("dist/cli.js");
const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "positronic-agy-cli-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("dist/cli.js", () => {
  it("prints usage and exits 1 when invoked without arguments", () => {
    expect(existsSync(CLI_DIST)).toBe(true);
    const res = spawnSync(process.execPath, [CLI_DIST], { encoding: "utf-8" });
    expect(res.status).toBe(1);
    expect(res.stdout).toContain("Usage: positronic <verb>");
  });

  it("forwards arguments and exit code via POSITRONIC_PYTHON", () => {
    expect(existsSync(CLI_DIST)).toBe(true);
    const dir = makeTempDir();
    const fakePython = path.join(dir, "fake-py.sh");
    writeFileSync(
      fakePython,
      "#!/usr/bin/env bash\nprintf 'forwarded:%s\\n' \"$*\"\nexit 0\n",
      "utf-8",
    );
    chmodSync(fakePython, 0o755);

    const res = spawnSync(process.execPath, [CLI_DIST, "stats", "--brain", "kairos", "--json"], {
      encoding: "utf-8",
      env: { ...process.env, POSITRONIC_PYTHON: fakePython },
    });
    expect(res.status).toBe(0);
    expect(res.stdout.trim()).toBe("forwarded:-m positronic_ai stats --brain kairos --json");
  });
});
