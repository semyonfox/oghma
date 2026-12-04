---
name: delete-comment
description: Use when asked to audit, delete or move code comments in OghmaNotes. Keep local decisions that explain an unusual constraint and update the per-file comment counts.
---

# Audit code comments

1. Run `node scripts/check-comments.mjs --inventory` to locate comments. The offsets are UTF-16 indices. Read the surrounding code and check its callers and history before calling an explanation stale.
2. Delete comments that repeat the code or describe behaviour that no longer exists. Delete excuses for implementation shortcuts and file or link an issue for each underlying fix. Group trivial follow-ups.
3. Keep a decision inline if it fits in one or two lines and only matters there. Record longer or cross-file decisions in `docs/decisions/`, link them from `docs/README.md`, and leave at most one line starting with `ADR-NNNN` at each relevant site.
4. Preserve licence and attribution notices, tool directives and shebangs. Skip generated code, vendored code and fixtures. Leave checksum-locked migrations intact.
5. Run `node scripts/check-comments.mjs --update` and inspect the baseline diff. Counts must decrease when comments are removed. A new comment needs a visible increase for that file in the same PR, including a new baseline entry for a new file. Give the reason in review.
6. Run `npm run lint:comments` and the checks for the affected code. Report how many comments were classified, how many lines were removed, what remains, and any issues filed.
