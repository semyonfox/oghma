# ADR-0001. Keep files from a partial vault import

Accepted. Recorded 2026-12-04.

A vault import publishes files as it reads the archive. Keep published files if a later entry fails, and mark the job failed with the number of failed files. A complete status means the entire archive was imported.

Vault jobs currently get one queue attempt. Import replay can duplicate notes because a later attempt cannot reliably identify entries that already published. Keep the one-attempt policy until replay can resume without making duplicates. See [issue #867](https://github.com/semyonfox/oghma/issues/867).

Workers refresh the job heartbeat as they process entries. Deploys can kill a worker before it records a terminal status. The stale-job check releases the user's single active slot once a job exceeds its expiry window. Queued work gets a longer window because it can legitimately wait in a busy queue. The [import pipeline](../engineering/import-pipeline.md) lists the current thresholds.
