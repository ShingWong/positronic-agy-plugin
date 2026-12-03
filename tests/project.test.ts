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

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { isNoiseDir, readProjectConfigFile, resolveProjectRoot } from "../src/lib/project.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "positronic-agy-proj-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("isNoiseDir", () => {
  it("flags root, home, temp, and empty paths as noise", () => {
    const homeDir = "/home/example";
    const tmpDir = "/tmp";
    expect(isNoiseDir("", { homeDir, tmpDir })).toBe(true);
    expect(isNoiseDir("/", { homeDir, tmpDir })).toBe(true);
    expect(isNoiseDir(homeDir, { homeDir, tmpDir })).toBe(true);
    expect(isNoiseDir(tmpDir, { homeDir, tmpDir })).toBe(true);
    expect(isNoiseDir("/workspace/app", { homeDir, tmpDir })).toBe(false);
  });
});

describe("resolveProjectRoot", () => {
  it("prefers non-noise cwd over workspacePaths", () => {
    const root = makeTempDir();
    const cwd = path.join(root, "proj-a");
    const ws = path.join(root, "proj-b");
    mkdirSync(cwd);
    mkdirSync(ws);

    const resolved = resolveProjectRoot(
      { cwd, workspacePaths: [ws] },
      { env: {}, homeDir: path.join(root, "home"), tmpDir: path.join(root, "tmp") },
    );
    expect(resolved).toBe(cwd);
  });

  it("skips noise cwd ($HOME) and selects workspacePaths[0]", () => {
    const root = makeTempDir();
    const homeDir = path.join(root, "home");
    const ws = path.join(root, "workspace-project");
    mkdirSync(homeDir);
    mkdirSync(ws);

    const resolved = resolveProjectRoot(
      { cwd: homeDir, workspacePaths: [ws] },
      { env: {}, homeDir, tmpDir: path.join(root, "tmp") },
    );
    expect(resolved).toBe(ws);
  });

  it("falls back to POSITRONIC_PROJECT_DIR and then ~/.config/positronic/project", () => {
    const root = makeTempDir();
    const homeDir = path.join(root, "home");
    const envDir = path.join(root, "from-env");
    const cfgDir = path.join(root, "from-config");
    mkdirSync(path.join(homeDir, ".config", "positronic"), { recursive: true });
    mkdirSync(envDir);
    mkdirSync(cfgDir);
    writeFileSync(
      path.join(homeDir, ".config", "positronic", "project"),
      `# comment\n\n${cfgDir}\n`,
      "utf-8",
    );

    expect(readProjectConfigFile(homeDir)).toBe(cfgDir);

    const fromEnv = resolveProjectRoot(
      { cwd: homeDir, workspacePaths: [] },
      { env: { POSITRONIC_PROJECT_DIR: envDir }, homeDir, tmpDir: path.join(root, "tmp") },
    );
    expect(fromEnv).toBe(envDir);

    const fromConfig = resolveProjectRoot(
      { cwd: homeDir, workspacePaths: [] },
      { env: {}, homeDir, tmpDir: path.join(root, "tmp") },
    );
    expect(fromConfig).toBe(cfgDir);
  });
});
