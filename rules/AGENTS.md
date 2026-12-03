<!-- SPDX-License-Identifier: AGPL-3.0-or-later OR LicenseRef-Commercial -->
<!-- Copyright (C) 2026 Shing Wong -->

# Positronic Memory Rule

Query the local positronic brain before re-deriving project context from files.

- Before answering project history questions, editing files, or resuming work, run:
  - `python3 -m positronic_ai recall "<topic>" --json`
  - `python3 -m positronic_ai recall "<topic>" --consolidation only --json` for distilled summaries first
  - `python3 -m positronic_ai ask "<object>" --json` for an entity's full timeline dossier
- If recall returns nothing relevant, re-derive from files normally. Empty recall is a valid result. Do not fabricate continuity.
- Never commit `.positronic/` or any `*.db` files. They hold local brain state and may contain private data.
