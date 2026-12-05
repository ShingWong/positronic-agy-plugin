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

import { existsSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

export interface ProjectRootInput {
  cwd?: string;
  workspacePaths?: string[];
}

export interface ProjectRootOptions {
  env?: NodeJS.ProcessEnv;
  homeDir?: string;
  tmpDir?: string;
  exists?: (filePath: string) => boolean;
}

function normalizeDir(dir: string | undefined): string | null {
  if (!dir) {
    return null;
  }
  const trimmed = dir.trim();
  if (!trimmed) {
    return null;
  }
  return path.resolve(trimmed);
}

/**
 * Identify directories that represent generic host roots rather than a real
 * project workspace (such as `$HOME`, `/`, or OS temp directory).
 */
export function isNoiseDir(
  dir: string | undefined,
  opts: { homeDir?: string; tmpDir?: string } = {},
): boolean {
  const resolved = normalizeDir(dir);
  if (!resolved) {
    return true;
  }

  const parsed = path.parse(resolved);
  if (resolved === parsed.root) {
    return true;
  }

  const homeDir = normalizeDir(opts.homeDir ?? os.homedir());
  if (homeDir && resolved === homeDir) {
    return true;
  }

  const tmpDir = normalizeDir(opts.tmpDir ?? os.tmpdir());
  if (tmpDir && resolved === tmpDir) {
    return true;
  }

  return false;
}

/**
 * Read the optional single-project override file `~/.config/positronic/project`.
 * Returns the first non-empty, non-comment line as a resolved path, or null.
 */
export function readProjectConfigFile(homeDir = os.homedir()): string | null {
  if (!homeDir) {
    return null;
  }
  const configPath = path.join(homeDir, ".config", "positronic", "project");
  try {
    const content = readFileSync(configPath, "utf-8");
    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith("#")) {
        continue;
      }
      if (line.startsWith("~/")) {
        return path.resolve(path.join(homeDir, line.slice(2)));
      }
      return path.resolve(line);
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Resolve the project root directory for a hook payload in strict priority:
 * 1. `payload.cwd` (when non-empty and not a noise directory)
 * 2. First non-noise path in `payload.workspacePaths` (or first existing entry)
 * 3. `POSITRONIC_PROJECT_DIR` environment variable
 * 4. `~/.config/positronic/project`
 * 5. Fallback to `payload.cwd` (even if noise) or `undefined`
 */
export function resolveProjectRoot(
  input: ProjectRootInput,
  opts: ProjectRootOptions = {},
): string | undefined {
  const env = opts.env ?? process.env;
  const homeDir = opts.homeDir ?? os.homedir();
  const tmpDir = opts.tmpDir ?? os.tmpdir();
  const exists = opts.exists ?? existsSync;

  const cwdResolved = normalizeDir(input.cwd);
  if (cwdResolved && !isNoiseDir(cwdResolved, { homeDir, tmpDir }) && exists(cwdResolved)) {
    return cwdResolved;
  }

  if (Array.isArray(input.workspacePaths)) {
    for (const candidate of input.workspacePaths) {
      const resolved = normalizeDir(candidate);
      if (resolved && !isNoiseDir(resolved, { homeDir, tmpDir }) && exists(resolved)) {
        return resolved;
      }
    }
  }

  const envProject = normalizeDir(env.POSITRONIC_PROJECT_DIR);
  if (envProject && exists(envProject)) {
    return envProject;
  }

  const fileProject = readProjectConfigFile(homeDir);
  if (fileProject && exists(fileProject)) {
    return fileProject;
  }

  return undefined;
}

export interface BrainConfigFlags {
  live?: boolean;
  capture_user?: boolean;
}

/**
 * Synchronously read `.positronic/config.json` flags (`live`, `capture_user`)
 * for a project root, or return null when no config file exists.
 */
export function readBrainConfig(projectRoot: string | undefined): BrainConfigFlags | null {
  if (!projectRoot) {
    return null;
  }
  const cfgPath = path.join(projectRoot, ".positronic", "config.json");
  try {
    const raw = readFileSync(cfgPath, "utf-8");
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return {
        live: typeof parsed.live === "boolean" ? parsed.live : undefined,
        capture_user: typeof parsed.capture_user === "boolean" ? parsed.capture_user : undefined,
      };
    }
  } catch {
    // Missing or unreadable config.json -> caller treats as unconfigured.
  }
  return null;
}
