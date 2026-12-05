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

import { realpathSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { type PaiJsonResult, type PaiRunOptions, runPaiJson } from "../lib/pai.js";
import { type ProjectRootOptions, resolveProjectRoot } from "../lib/project.js";
import { type AgyHookPayload, readStdinJson, writeHookOutput } from "../lib/stdin.js";

const SESSION_START_TIMEOUT_MS = 5000;

interface WakePayload {
  brief?: string;
}

export interface SessionStartDeps {
  runJson?: <T = Record<string, unknown>>(args: string[], opts?: PaiRunOptions) => PaiJsonResult<T>;
  projectOpts?: ProjectRootOptions;
  paiOpts?: PaiRunOptions;
}

/**
 * Format an active wake brief into an AGY `SessionStart` response.
 * Returns `{}` silently for uninitialized workspaces or unavailable PAI.
 * Read-only: never invokes `ingest`.
 */
export function handleSessionStart(
  payload: AgyHookPayload | null,
  deps: SessionStartDeps = {},
): Record<string, unknown> {
  if (!payload) {
    return {};
  }

  const projectRoot = resolveProjectRoot(
    { cwd: payload.cwd, workspacePaths: payload.workspacePaths },
    deps.projectOpts,
  );
  if (!projectRoot) {
    return {};
  }

  const execJson = deps.runJson ?? runPaiJson;
  const wakeRes = execJson<WakePayload>(["wake", "--json"], {
    ...deps.paiOpts,
    cwd: projectRoot,
    timeoutMs: deps.paiOpts?.timeoutMs ?? SESSION_START_TIMEOUT_MS,
  });

  const brief = typeof wakeRes.data?.brief === "string" ? wakeRes.data.brief.trim() : "";
  if (!wakeRes.ok || !brief || brief.startsWith("(no brain")) {
    return {};
  }

  return {
    injectSteps: [
      {
        systemMessage: {
          systemMessage: `Positronic memory active for this workspace:\n${brief}`,
        },
      },
    ],
  };
}

function isMainModule(): boolean {
  if (!process.argv[1]) {
    return false;
  }
  try {
    return realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1]);
  } catch {
    return import.meta.url === pathToFileURL(process.argv[1]).href;
  }
}

if (isMainModule()) {
  try {
    const payload = readStdinJson();
    const out = handleSessionStart(payload);
    writeHookOutput(out);
  } catch {
    writeHookOutput({});
  }
  process.exit(0);
}
