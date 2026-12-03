---
name: positronic-prune
description: >-
  Run tau-decay pruning on the live local positronic brain according to its
  retention profile. Use when the user invokes /positronic-prune or asks to
  prune and compact stored episodes on demand.
---

<!-- SPDX-License-Identifier: AGPL-3.0-or-later OR LicenseRef-Commercial -->
<!-- Copyright (C) 2026 Shing Wong -->

# Positronic Prune

Run from the workspace root:

```bash
python3 -m positronic_ai prune --json
```

## Steps

1. Execute the `prune` command from the project root.
2. Report the returned counts (`scanned`, `day_merged`, `week_merged`, `expired`, `residues`, `objects_dormant`, `objects_forgotten`) clearly in one short summary.
3. If pruning is skipped because `live: false` or no brain is initialized, state that plainly and note that `positronic init` configures a brain.
