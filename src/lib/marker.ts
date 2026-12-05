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

import { appendFileSync, mkdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { type PaiJsonResult, type PaiRunOptions, runPaiJson } from "./pai.js";
import { readBrainConfig } from "./project.js";

export const MARKER_MAX_CHARS = 1000;
export const DEFAULT_FALLBACK_MARKER = "session compacted";

const ANCHORS_SQL =
  "SELECT json_extract(features_json,'$.body_text') t FROM episode WHERE is_anchor=1 AND kind='message' ORDER BY tau DESC LIMIT 4";
const OBJECTS_SQL =
  "SELECT canonical_name FROM object ORDER BY COALESCE(last_seen_tau,first_seen_tau) DESC LIMIT 8";

interface QueryRowsPayload {
  results?: Array<Record<string, unknown>>;
}

export interface ComposeMarkerOptions extends PaiRunOptions {
  fallback?: string;
  runJson?: <T = Record<string, unknown>>(args: string[], opts?: PaiRunOptions) => PaiJsonResult<T>;
}

export interface PruneLogOptions {
  homeDir?: string;
  logPath?: string;
}

export interface CompactionPassOptions extends ComposeMarkerOptions, PruneLogOptions {
  conversationId?: string;
}

export interface CompactionPassResult {
  pruned: boolean;
  consolidated: boolean;
  markerLength: number;
}

export function getPruneLogPath(opts: PruneLogOptions = {}): string {
  if (opts.logPath) {
    return opts.logPath;
  }
  const homeDir = opts.homeDir ?? os.homedir();
  return path.join(homeDir, ".cache", "positronic", "prune.log");
}

export function appendPruneLog(message: string, opts: PruneLogOptions = {}): void {
  const logPath = getPruneLogPath(opts);
  try {
    mkdirSync(path.dirname(logPath), { recursive: true });
    appendFileSync(logPath, `[${new Date().toISOString()}] ${message}\n`, "utf-8");
  } catch {
    // Logging must never crash a compaction worker.
  }
}

/**
 * Compose a content-carrying consolidation marker from recent anchors and objects
 * via PAI SQL queries. Falls back to a concise boundary string when no anchors exist.
 */
export function composeConsolidationMarker(opts: ComposeMarkerOptions = {}): string {
  const execJson = opts.runJson ?? runPaiJson;
  const fallback = opts.fallback ?? DEFAULT_FALLBACK_MARKER;

  const anchorRes = execJson<QueryRowsPayload>(["query", "--sql", ANCHORS_SQL, "--json"], opts);
  const objectRes = execJson<QueryRowsPayload>(["query", "--sql", OBJECTS_SQL, "--json"], opts);

  const fragments: string[] = [];
  for (const row of anchorRes.data?.results ?? []) {
    if (typeof row.t === "string") {
      const cleaned = row.t.replace(/\s+/g, " ").trim();
      if (cleaned) {
        fragments.push(cleaned);
      }
    }
  }

  const names: string[] = [];
  for (const row of objectRes.data?.results ?? []) {
    if (typeof row.canonical_name === "string") {
      const cleaned = row.canonical_name.trim();
      if (cleaned) {
        names.push(cleaned);
      }
    }
  }

  if (fragments.length === 0) {
    return fallback;
  }

  let text = fragments.slice(0, 4).join(" | ");
  if (names.length > 0) {
    text += ` objects: ${names.slice(0, 8).join(", ")}`;
  }

  return text.slice(0, MARKER_MAX_CHARS);
}

/**
 * Execute one background compaction pass: prune live brain, compose marker,
 * write consolidation episode, and append status lines to `~/.cache/positronic/prune.log`.
 */
export function runCompactionPass(opts: CompactionPassOptions = {}): CompactionPassResult {
  const execJson = opts.runJson ?? runPaiJson;
  const convLabel = opts.conversationId ? ` conv=${opts.conversationId}` : "";

  const brainCfg = readBrainConfig(opts.cwd);
  if (brainCfg?.live === false) {
    appendPruneLog(`skip live=false${convLabel}`, opts);
    return { pruned: false, consolidated: false, markerLength: 0 };
  }

  const pruneRes = execJson<Record<string, unknown>>(["prune", "--json"], opts);
  appendPruneLog(
    `prune ok=${pruneRes.ok}${convLabel} summary=${JSON.stringify(pruneRes.data ?? {})}`,
    opts,
  );

  const fallback = opts.conversationId
    ? `session compacted ${opts.conversationId}`
    : DEFAULT_FALLBACK_MARKER;
  const marker = composeConsolidationMarker({ ...opts, fallback });

  const consolidateRes = execJson<Record<string, unknown>>(
    ["consolidate", `--text=${marker}`, "--arousal", "0.3", "--json"],
    opts,
  );
  appendPruneLog(
    `consolidate ok=${consolidateRes.ok}${convLabel} len=${marker.length} res=${JSON.stringify(consolidateRes.data ?? {})}`,
    opts,
  );

  return {
    pruned: pruneRes.ok,
    consolidated: consolidateRes.ok,
    markerLength: marker.length,
  };
}
