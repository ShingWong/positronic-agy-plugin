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
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { parseWorkerArgs } from "../src/hooks/compact-worker.js";
import {
  type DetachCompactionRequest,
  POST_COMPACTION_REMINDER,
  handlePreInvocation,
} from "../src/hooks/pre-invocation.js";
import { handleSessionStart } from "../src/hooks/session-start.js";
import { handleStop } from "../src/hooks/stop.js";
import { LIVE_INGEST_CHAR_CAP, type PaiJsonResult, type PaiRunResult } from "../src/lib/pai.js";

const tempDirs: string[] = [];

function makeTempDir(prefix = "positronic-agy-hooks-"): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

function okRun(stdout = "{}"): PaiRunResult {
  return { ok: true, status: 0, stdout, stderr: "" };
}

function okJson<T>(data: T): PaiJsonResult<T> {
  return { ok: true, data, raw: okRun(JSON.stringify(data)) };
}

describe("handleSessionStart", () => {
  it("injects systemMessage brief when wake returns an active brain", () => {
    const projectDir = makeTempDir();
    const calls: string[][] = [];

    const out = handleSessionStart(
      {
        conversationId: "conv-ss-1",
        cwd: projectDir,
        workspacePaths: [projectDir],
        hookEventName: "SessionStart",
      },
      {
        runJson: <T,>(args: string[]) => {
          calls.push(args);
          return okJson({ brief: "μ orientation — kairos\nanchors:\n  τ=12.0  phase 1" } as T);
        },
      },
    );

    expect(calls).toEqual([["wake", "--json"]]);
    expect(out).toEqual({
      injectSteps: [
        {
          systemMessage: {
            systemMessage:
              "Positronic memory active for this workspace:\nμ orientation — kairos\nanchors:\n  τ=12.0  phase 1",
          },
        },
      ],
    });
  });

  it("returns empty object silently for uninitialized workspaces", () => {
    const projectDir = makeTempDir();
    const out = handleSessionStart(
      { conversationId: "conv-ss-2", cwd: projectDir, workspacePaths: [projectDir] },
      {
        runJson: <T,>() => okJson({ brief: "(no brains configured — run positronic init)" } as T),
      },
    );
    expect(out).toEqual({});
  });
});

describe("handlePreInvocation", () => {
  it("deduplicates user prompt ingestion, caps at 4000 chars, and spawns detached compaction once", () => {
    const root = makeTempDir();
    const projectDir = path.join(root, "workspace");
    const stateDir = path.join(root, "state");
    mkdirSync(projectDir);

    const commands: string[][] = [];
    const compactions: DetachCompactionRequest[] = [];
    const deps = {
      stateOpts: { stateDir },
      runCommand: (args: string[]) => {
        commands.push(args);
        return okRun();
      },
      spawnCompaction: (req: DetachCompactionRequest) => {
        compactions.push(req);
      },
    };

    const longPrompt = "P".repeat(LIVE_INGEST_CHAR_CAP + 250);

    // First model step of turn 1: ingests prompt (sliced to 4000), sets baseline 30.
    const r1 = handlePreInvocation(
      {
        conversationId: "conv-pre-1",
        cwd: projectDir,
        invocationNum: 1,
        initialNumSteps: 30,
        lastUserInput: longPrompt,
      },
      deps,
    );
    expect(r1).toEqual({});
    expect(commands).toHaveLength(1);
    expect(commands[0][0]).toBe("ingest");
    expect(commands[0][1].startsWith("--text=")).toBe(true);
    expect(commands[0][1].slice("--text=".length)).toHaveLength(LIVE_INGEST_CHAR_CAP);
    expect(commands[0]).toContain("--role");
    expect(commands[0]).toContain("user");
    expect(compactions).toHaveLength(0);

    // Second model step in same turn (same lastUserInput): skipped!
    const r2 = handlePreInvocation(
      {
        conversationId: "conv-pre-1",
        cwd: projectDir,
        invocationNum: 2,
        initialNumSteps: 32,
        lastUserInput: longPrompt,
      },
      deps,
    );
    expect(r2).toEqual({});
    expect(commands).toHaveLength(1);

    // Compaction occurs: initialNumSteps drops from 32 -> 6.
    // Must spawn detached compaction (never sync prune/consolidate) and emit injectSteps once.
    const r3 = handlePreInvocation(
      {
        conversationId: "conv-pre-1",
        cwd: projectDir,
        invocationNum: 3,
        initialNumSteps: 6,
        lastUserInput: "Continue after compaction",
      },
      deps,
    );
    expect(r3).toEqual({
      injectSteps: [
        {
          systemMessage: {
            systemMessage: POST_COMPACTION_REMINDER,
          },
        },
      ],
    });
    expect(compactions).toEqual([{ cwd: projectDir, conversationId: "conv-pre-1", logPath: undefined }]);
    // Verify no synchronous prune or consolidate ran in PreInvocation.
    expect(commands.some((c) => c[0] === "prune" || c[0] === "consolidate")).toBe(false);

    // Next turns in the compacted session (6, 8, 14): must NOT re-emit reminder or re-compact.
    const r4 = handlePreInvocation(
      {
        conversationId: "conv-pre-1",
        cwd: projectDir,
        invocationNum: 4,
        initialNumSteps: 6,
        lastUserInput: "Continue after compaction",
      },
      deps,
    );
    const r5 = handlePreInvocation(
      {
        conversationId: "conv-pre-1",
        cwd: projectDir,
        invocationNum: 5,
        initialNumSteps: 10,
        lastUserInput: "Another follow-up",
      },
      deps,
    );
    expect(r4).toEqual({});
    expect(r5).toEqual({});
    expect(compactions).toHaveLength(1);
  });

  it("respects live: false and capture_user: false, passes --text=, and retries failed ingests", () => {
    const root = makeTempDir();
    const projectDir = path.join(root, "workspace");
    const stateDir = path.join(root, "state");
    mkdirSync(path.join(projectDir, ".positronic"), { recursive: true });

    // live: false disables both ingest and compaction.
    writeFileSync(
      path.join(projectDir, ".positronic", "config.json"),
      JSON.stringify({ live: false, capture_user: true }),
      "utf-8",
    );
    const commands: string[][] = [];
    const compactions: DetachCompactionRequest[] = [];
    const baseDeps = {
      stateOpts: { stateDir },
      runCommand: (args: string[]) => {
        commands.push(args);
        return okRun();
      },
      spawnCompaction: (req: DetachCompactionRequest) => {
        compactions.push(req);
      },
    };
    handlePreInvocation(
      { conversationId: "conv-live-off", cwd: projectDir, initialNumSteps: 20, lastUserInput: "hello" },
      baseDeps,
    );
    expect(commands).toHaveLength(0);

    // live: true, capture_user: false skips user prompt ingestion.
    writeFileSync(
      path.join(projectDir, ".positronic", "config.json"),
      JSON.stringify({ live: true, capture_user: false }),
      "utf-8",
    );
    handlePreInvocation(
      { conversationId: "conv-cap-off", cwd: projectDir, initialNumSteps: 20, lastUserInput: "secret prompt" },
      baseDeps,
    );
    expect(commands).toHaveLength(0);

    // live: true, capture_user: true passes --text= (safe for leading --) and does not record hash on failure.
    writeFileSync(
      path.join(projectDir, ".positronic", "config.json"),
      JSON.stringify({ live: true, capture_user: true }),
      "utf-8",
    );
    let attempts = 0;
    const retryDeps = {
      stateOpts: { stateDir },
      runCommand: (args: string[]) => {
        commands.push(args);
        attempts += 1;
        return attempts === 1
          ? { ok: false, status: 1, stdout: "", stderr: "transient" }
          : okRun();
      },
    };
    handlePreInvocation(
      { conversationId: "conv-retry", cwd: projectDir, initialNumSteps: 1, lastUserInput: "--brain evil" },
      retryDeps,
    );
    handlePreInvocation(
      { conversationId: "conv-retry", cwd: projectDir, initialNumSteps: 2, lastUserInput: "--brain evil" },
      retryDeps,
    );
    expect(attempts).toBe(2);
    expect(commands[0][1]).toBe("--text=--brain evil");
  });
});

describe("handleStop", () => {
  it("ingests latest PLANNER_RESPONSE assistant message once and returns empty object", async () => {
    const root = makeTempDir();
    const projectDir = path.join(root, "workspace");
    const stateDir = path.join(root, "state");
    const transcriptPath = path.join(root, "transcript.jsonl");
    mkdirSync(projectDir);

    writeFileSync(
      transcriptPath,
      [
        JSON.stringify({
          step_index: 1,
          source: "USER_EXPLICIT",
          type: "USER_INPUT",
          status: "DONE",
          content: "Hi",
        }),
        JSON.stringify({
          step_index: 2,
          source: "MODEL",
          type: "PLANNER_RESPONSE",
          status: "DONE",
          content: "Assistant summary of Phase 2.",
        }),
      ].join("\n") + "\n",
      "utf-8",
    );

    const commands: string[][] = [];
    const deps = {
      stateOpts: { stateDir },
      transcriptOpts: { retryDelayMs: 5 },
      runCommand: (args: string[]) => {
        commands.push(args);
        return okRun();
      },
    };

    const out1 = await handleStop(
      {
        conversationId: "conv-stop-1",
        cwd: projectDir,
        transcriptPath,
        terminationReason: "NO_TOOL_CALL",
      },
      deps,
    );
    expect(out1).toEqual({});
    expect(commands).toEqual([
      ["ingest", "--text=Assistant summary of Phase 2.", "--arousal", "0.5", "--dedup", "--role", "assistant"],
    ]);

    // Running Stop again with no new assistant step falls back to turn boundary on NO_TOOL_CALL.
    const out2 = await handleStop(
      {
        conversationId: "conv-stop-1",
        cwd: projectDir,
        transcriptPath,
        terminationReason: "NO_TOOL_CALL",
      },
      deps,
    );
    expect(out2).toEqual({});
    expect(commands).toHaveLength(2);
    expect(commands[1]).toEqual(["consolidate", "turn boundary", "--arousal", "0.2"]);
  });

  it("skips ingestion when terminationReason is USER_CANCELED or ERROR", async () => {
    const projectDir = makeTempDir();
    const commands: string[][] = [];
    const out = await handleStop(
      {
        conversationId: "conv-stop-cancel",
        cwd: projectDir,
        terminationReason: "USER_CANCELED",
      },
      {
        runCommand: (args: string[]) => {
          commands.push(args);
          return okRun();
        },
      },
    );
    expect(out).toEqual({});
    expect(commands).toHaveLength(0);
  });

  it("does not advance assistant cursor when ingest fails and honors live: false", async () => {
    const root = makeTempDir();
    const projectDir = path.join(root, "workspace");
    const stateDir = path.join(root, "state");
    const transcriptPath = path.join(root, "transcript.jsonl");
    mkdirSync(path.join(projectDir, ".positronic"), { recursive: true });
    writeFileSync(
      transcriptPath,
      `${JSON.stringify({
        step_index: 3,
        source: "MODEL",
        type: "PLANNER_RESPONSE",
        status: "DONE",
        content: "--flag-like assistant reply",
      })}\n`,
      "utf-8",
    );

    // live: false skips stop completely.
    writeFileSync(
      path.join(projectDir, ".positronic", "config.json"),
      JSON.stringify({ live: false }),
      "utf-8",
    );
    const commands: string[][] = [];
    await handleStop(
      { conversationId: "conv-stop-live", cwd: projectDir, transcriptPath, terminationReason: "NO_TOOL_CALL" },
      {
        stateOpts: { stateDir },
        transcriptOpts: { retryDelayMs: 5 },
        runCommand: (args: string[]) => {
          commands.push(args);
          return okRun();
        },
      },
    );
    expect(commands).toHaveLength(0);

    // live: true with first failure retries on second Stop.
    writeFileSync(
      path.join(projectDir, ".positronic", "config.json"),
      JSON.stringify({ live: true }),
      "utf-8",
    );
    let attempts = 0;
    const retryDeps = {
      stateOpts: { stateDir },
      transcriptOpts: { retryDelayMs: 5 },
      runCommand: (args: string[]) => {
        commands.push(args);
        attempts += 1;
        return attempts === 1
          ? { ok: false, status: 1, stdout: "", stderr: "locked" }
          : okRun();
      },
    };
    await handleStop(
      { conversationId: "conv-stop-retry", cwd: projectDir, transcriptPath, terminationReason: "NO_TOOL_CALL" },
      retryDeps,
    );
    await handleStop(
      { conversationId: "conv-stop-retry", cwd: projectDir, transcriptPath, terminationReason: "NO_TOOL_CALL" },
      retryDeps,
    );
    expect(attempts).toBe(2);
    expect(commands[0][1]).toBe("--text=--flag-like assistant reply");
  });
});

describe("parseWorkerArgs", () => {
  it("parses --cwd, --conversation-id, and --log-path flags", () => {
    expect(
      parseWorkerArgs([
        "--cwd",
        "/workspace/demo",
        "--conversation-id",
        "conv-9",
        "--log-path",
        "/cache/prune.log",
      ]),
    ).toEqual({
      cwd: "/workspace/demo",
      conversationId: "conv-9",
      logPath: "/cache/prune.log",
    });
  });
});

describe("compiled hook subprocess contract (dist/hooks/*.js)", () => {
  it("fails open with valid {} JSON and exit 0 on malformed stdin", () => {
    for (const script of [
      "dist/hooks/session-start.js",
      "dist/hooks/pre-invocation.js",
      "dist/hooks/stop.js",
    ]) {
      const res = spawnSync(process.execPath, [path.resolve(script)], {
        input: "{not-valid-json",
        encoding: "utf-8",
      });
      expect(res.status).toBe(0);
      expect(JSON.parse(res.stdout.trim())).toEqual({});
    }
  });

  it("runs compact-worker.js end-to-end against a fake python and writes prune.log", () => {
    const dir = makeTempDir();
    const logPath = path.join(dir, "prune.log");
    const fakePython = path.join(dir, "fake-python.sh");
    writeFileSync(
      fakePython,
      [
        "#!/usr/bin/env bash",
        'case "$3" in',
        '  prune) echo \'{"ok":true,"scanned":4,"expired":1}\' ;;',
        '  query) echo \'{"results":[]}\' ;;',
        '  consolidate) echo \'{"ok":true,"tau":10.5,"episode_id":"ep-9"}\' ;;',
        '  *) echo \'{"ok":true}\' ;;',
        "esac",
      ].join("\n") + "\n",
      "utf-8",
    );
    chmodSync(fakePython, 0o755);

    const res = spawnSync(
      process.execPath,
      [
        path.resolve("dist/hooks/compact-worker.js"),
        "--cwd",
        dir,
        "--conversation-id",
        "conv-w1",
        "--log-path",
        logPath,
      ],
      {
        encoding: "utf-8",
        env: { ...process.env, POSITRONIC_PYTHON: fakePython },
      },
    );

    expect(res.status).toBe(0);
    const logText = readFileSync(logPath, "utf-8");
    expect(logText).toContain("prune ok=true conv=conv-w1");
    expect(logText).toContain("consolidate ok=true conv=conv-w1");
  });
});
