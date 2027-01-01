# Restoring OghmaNotes

> **Status:** Current runbook
>
> **Last practised:** 2027-01-01, on copies only

The private disaster recovery guide has the snapshot names, paths, credentials and the
steps for a real recovery, under "Restore from the nightly exports". This page holds the
practice and its record.

## Practice record, 2027-01-01

The nightly dump from 02:45 that morning was fetched from the offsite copy and
restored into a throwaway database with no network. The live database was only read.

| Step | Time |
|---|---|
| Fetch the database dump (498 MB) and a file archive (1.25 GB) from offsite | 1 min 38 s |
| Check both against the nightly files. Same SHA-256 | 16 s |
| Start an empty PostgreSQL 18 | 7 s |
| Restore the database, no errors | 46 s |
| Compare with live | 8 s |
| Unpack the file archive, 1,928 files | 4 s |

- All 59 tables held the same rows as live. The comparison left out rows added
  after the backup.
- All 113 migrations, 656 columns, 18 triggers and 15 functions matched. There were
  678 constraints and 239 indexes on both sides, and no index was invalid.

Not covered: starting the app on the restored copy, loading a Qdrant snapshot, and the
files in object storage.

## Practise a restore

This only reads the live database. Run it when the server is quiet.

1. Find the newest offsite snapshot and restore only the database dump into a new
   private folder.

   ```bash
   restic -r <offsite repository> --no-lock snapshots --tag server-home
   restic -r <offsite repository> --no-lock restore <snapshot> --target <new folder> --include <path to oghma.dump>
   ```

2. Start an empty database with no network, held in memory. Use the same image tag
   as the live database.

   ```bash
   docker run -d --name oghma-restore-practice --network none \
     --memory 4g --memory-swap 4g --cpus 2 \
     --tmpfs /var/lib/postgresql:size=3g \
     -e POSTGRES_HOST_AUTH_METHOD=trust -e POSTGRES_USER=oghma_admin -e POSTGRES_DB=oghma \
     -v <folder with the dump>:/b:ro pgvector/pgvector:0.8.2-pg18
   docker exec oghma-restore-practice pg_isready -h 127.0.0.1 -U oghma_admin -d oghma
   ```

3. Restore. Any error stops it.

   ```bash
   docker exec oghma-restore-practice pg_restore -U oghma_admin -d oghma \
     --exit-on-error --no-owner --no-privileges -j 2 /b/oghma.dump
   ```

4. Compare row counts, `app.schema_migrations`, constraints and indexes with live.
   Open live with `PGOPTIONS='-c default_transaction_read_only=on'`. Compare counts
   and hashes only, because the rows are real people's notes.
5. Delete both copies.

   ```bash
   docker rm -fv oghma-restore-practice
   rm -r <new folder>
   ```
