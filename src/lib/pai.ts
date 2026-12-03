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
import { accessSync, constants as fsConstants } from "node:fs";
import os from "node:os";
import path from "node:path";

export const LIVE_INGEST_CHAR_CAP = 4000;
export const DEFAULT_PAI_TIMEOUT_MS = 15000;

export interface ResolvePythonOptions {
  env?: NodeJS.ProcessEnv;
  homeDir?: string;
  isExecutable?: (filePath: string) => boolean;
}

export interface PaiRunOptions {
  cwd?: string;
  timeoutMs?: number;
  pythonBin?: string;
  env?: NodeJS.ProcessEnv;
  homeDir?: string;
}

export interface PaiRunResult {
  ok: boolean;
  status: number | null;
  stdout: string;
  stderr: string;
  error?: string;
}

export interface PaiJsonResult<T = Record<string, unknown>> {
  ok: boolean;
  data: T | null;
  raw: PaiRunResult;
}

function defaultIsExecutable(filePath: string): boolean {
  try {
    accessSync(filePath, fsConstants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * Resolve the Python executable for invoking `positronic_ai`:
 * 1. `POSITRONIC_PYTHON` environment variable (if non-empty)
 * 2. `~/.local/share/positronic/venv/bin/python3` (if executable)
 * 3. `python3` (system default fallback)
 */
export function resolvePython(opts: ResolvePythonOptions = {}): string {
  const env = opts.env ?? process.env;
  const envPython = env.POSITRONIC_PYTHON?.trim();
  if (envPython) {
    return envPython;
  }

  const homeDir = opts.homeDir ?? os.homedir();
  const isExecutable = opts.isExecutable ?? defaultIsExecutable;
  if (homeDir) {
    const venvPython = path.join(homeDir, ".local", "share", "positronic", "venv", "bin", "python3");
    if (isExecutable(venvPython)) {
      return venvPython;
    }
  }

  return "python3";
}

/**
 * Slice live-ingested message text to the plugin-side character cap.
 */
export function truncateForIngest(text: string, maxChars = LIVE_INGEST_CHAR_CAP): string {
  const trimmed = text.trim();
  if (trimmed.length <= maxChars) {
    return trimmed;
  }
  return trimmed.slice(0, maxChars);
}

/**
 * Spawn `<python> -m positronic_ai <args...>` without throwing on failure.
 */
export function runPai(args: string[], opts: PaiRunOptions = {}): PaiRunResult {
  const pythonBin = opts.pythonBin ?? resolvePython({ env: opts.env, homeDir: opts.homeDir });
  try {
    const result = spawnSync(pythonBin, ["-m", "positronic_ai", ...args], {
      cwd: opts.cwd,
      env: opts.env ?? process.env,
      encoding: "utf-8",
      timeout: opts.timeoutMs ?? DEFAULT_PAI_TIMEOUT_MS,
      maxBuffer: 10 * 1024 * 1024,
    });

    const stdout = typeof result.stdout === "string" ? result.stdout : "";
    const stderr = typeof result.stderr === "string" ? result.stderr : "";
    if (result.error) {
      return {
        ok: false,
        status: result.status,
        stdout,
        stderr,
        error: result.error.message,
      };
    }

    return {
      ok: result.status === 0,
      status: result.status,
      stdout,
      stderr,
    };
  } catch (err) {
    return {
      ok: false,
      status: null,
      stdout: "",
      stderr: "",
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * Parse JSON from PAI stdout, tolerating leading non-JSON diagnostic lines.
 */
export function parsePaiJson<T = Record<string, unknown>>(stdout: string): T | null {
  const trimmed = stdout.trim();
  if (!trimmed) {
    return null;
  }

  try {
    return JSON.parse(trimmed) as T;
  } catch {
    // Some PAI subcommands emit diagnostic lines before the JSON block.
    const lines = trimmed.split(/\r?\n/);
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i].trimStart();
      if (line.startsWith("{") || line.startsWith("[")) {
        const candidate = lines.slice(i).join("\n");
        try {
          return JSON.parse(candidate) as T;
        } catch {
          // Continue scanning for a valid JSON start line.
        }
      }
    }
    return null;
  }
}

/**
 * Run a PAI verb and parse its JSON stdout payload safely.
 */
export function runPaiJson<T = Record<string, unknown>>(
  args: string[],
  opts: PaiRunOptions = {},
): PaiJsonResult<T> {
  const raw = runPai(args, opts);
  const data = parsePaiJson<T>(raw.stdout);
  return {
    ok: raw.ok && data !== null,
    data,
    raw,
  };
}
