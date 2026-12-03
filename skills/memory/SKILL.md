---
name: memory
description: >-
  Query the local positronic brain before re-deriving project context, past
  decisions, or entity history from files. Use whenever prior session facts or
  long-term continuity are needed.
---

<!-- SPDX-License-Identifier: AGPL-3.0-or-later OR LicenseRef-Commercial -->
<!-- Copyright (C) 2026 Shing Wong -->

# Memory — consult the positronic brain

Query the local project brain (`.positronic/`) before scanning files from scratch. Hooks automatically capture user prompts and assistant replies, so retrieval is fast and already populated.

## Core commands

Run from the workspace root (use `positronic` or `python3 -m positronic_ai`):

- **Distilled summaries first:**
  `python3 -m positronic_ai recall "<topic>" --consolidation only --json`
- **Full fuzzy recall across federated brains:**
  `python3 -m positronic_ai recall "<topic>" --json`
- **Entity dossier (polytemporal sighting timeline):**
  `python3 -m positronic_ai ask "<object>" --json`
- **Direct search or SQL audit:**
  `python3 -m positronic_ai query "<text>" --k 8 --json`

## Guidance

- `recall` returns live matches plus an `object` digest when the cue matches a tracked entity. When the digest is not enough, run `ask "<object>"` to inspect every sighting by `tau` and `wall`.
- Cite the recalled `tau` when referencing a past decision.
- If recall returns no relevant matches, say so plainly and fall back to reading files normally. Never fabricate continuity.
