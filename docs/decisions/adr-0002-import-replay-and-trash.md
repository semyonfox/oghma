# ADR-0002. Fence Canvas cache replay against Trash

Accepted. Recorded 2026-12-04.

Treat cache replay like fresh extraction. Hold the user's Trash lifecycle lock across the active-note check, SQL chunk replacement and note update. Replay may start while a note is visible and reach publication after the note or its parent enters Trash.

Qdrant writes and PostgreSQL updates cannot commit together. Once the replay has written vectors, check the owning note again. Retain the vectors when the note enters Trash and make them unsearchable so Restore can reuse them. Remove late vectors when permanent deletion has already removed their note. The scheduled reconciliation also hides vectors if Qdrant was unavailable during the original Trash transition.

PostgreSQL remains the access-control boundary. Hiding retained vectors keeps trashed files from taking up slots in the semantic search results.
