---
name: positronic-consolidate
description: >-
  Write a distilled consolidation episode into the local positronic brain. Use
  when the user invokes /positronic-consolidate or wants to checkpoint key
  decisions and milestones from the current session.
---

<!-- SPDX-License-Identifier: AGPL-3.0-or-later OR LicenseRef-Commercial -->
<!-- Copyright (C) 2026 Shing Wong -->

# Positronic Consolidate

Run from the workspace root:

```bash
python3 -m positronic_ai consolidate "<summary>" --arousal 0.4 --json
```

## Steps

1. If the user supplied summary text, use it directly. Otherwise, draft a concise, factual summary of the key decisions, changes, and outcomes from the current session.
2. Run the `consolidate` command from the project root.
3. Report the resulting brain name, `tau`, and `episode_id` in one calm line.
