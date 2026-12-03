---
name: positronic-ask
description: >-
  Retrieve the full polytemporal dossier for a named entity or object from the
  local positronic brain. Use when the user invokes /positronic-ask or wants the
  complete history of a component, project, or decision.
---

<!-- SPDX-License-Identifier: AGPL-3.0-or-later OR LicenseRef-Commercial -->
<!-- Copyright (C) 2026 Shing Wong -->

# Positronic Ask

Run from the workspace root:

```bash
python3 -m positronic_ai ask "<object>" --json
```

## Steps

1. If no object or entity name was provided, ask the user which entity to inspect.
2. Execute the command from the project root.
3. Present the canonical name, kind, status, and key sightings ordered by `tau` and `wall`, distinguishing latest consolidations from earlier turns.
4. If the entity is not found, report that plainly and suggest running `/positronic-recall` with a broader query.
