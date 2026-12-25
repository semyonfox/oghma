# ADR-0001. Keep files from a partial vault import

Accepted. Recorded 2026-12-04. Resume added 2026-12-23.

A vault import publishes files as it reads the archive. Keep published files if a later entry fails, and mark the job failed with the number of failed files. A complete status means every file with a usable path was imported. Files refused because of their path are listed in `error_message` on the complete job, since importing the same ZIP again cannot fix them.

A file whose search indexing fails still counts as imported. Its note keeps `reindex_requested_at`, and the reindex poll indexes it later.

Each published entry gets a row in `app.vault_import_entries`, written in the same transaction as its note. The key is the user, a fingerprint of the ZIP's central directory and the entry's position, so it survives both a queue redelivery and uploading the same ZIP again. A resumed import skips finished entries, finishes extraction for published ones and imports the rest. Completing the import deletes the rows. Since 2026-12-25 a finished ZIP imported again adds only files that are new or changed, because `app.vault_import_items` remembers each file's path and hash. A file whose note is in Trash is imported again.

A worker claims the job with a token and every publishing transaction checks it. When BullMQ redelivers a job after its worker died, the new worker takes a new token and the old one can publish nothing more. A `processing` job without a token was started by a release that recorded no entries. It is never resumed.

Vault jobs still get one queue attempt. That limits retries after an error the user sees. It does not limit the redelivery after a worker dies.

Workers refresh the job heartbeat as they process entries. Deploys can kill a worker before it records a terminal status. The stale-job check releases the user's single active slot once a job exceeds its expiry window. Queued work gets a longer window because it can legitimately wait in a busy queue. The [import pipeline](../engineering/import-pipeline.md) lists the current thresholds.
