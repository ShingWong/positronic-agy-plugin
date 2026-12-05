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
import { appendPruneLog, runCompactionPass } from "../lib/marker.js";

export interface CompactWorkerArgs {
  cwd?: string;
  conversationId?: string;
  logPath?: string;
}

export function parseWorkerArgs(argv: string[]): CompactWorkerArgs {
  const parsed: CompactWorkerArgs = {};
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    const next = argv[i + 1];
    if (flag === "--cwd" && next !== undefined) {
      parsed.cwd = next;
      i += 1;
    } else if (flag === "--conversation-id" && next !== undefined) {
      parsed.conversationId = next;
      i += 1;
    } else if (flag === "--log-path" && next !== undefined) {
      parsed.logPath = next;
      i += 1;
    }
  }
  return parsed;
}

export function runCompactWorker(argv: string[]): void {
  const args = parseWorkerArgs(argv);
  try {
    runCompactionPass({
      cwd: args.cwd,
      conversationId: args.conversationId,
      logPath: args.logPath,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    appendPruneLog(`compact-worker error: ${msg}`, { logPath: args.logPath });
  }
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
  runCompactWorker(process.argv.slice(2));
  process.exit(0);
}
