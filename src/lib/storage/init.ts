import { createS3ConfigFromEnv, StoreS3 } from './s3';

let storageProvider: StoreS3 | null = null;

/**
 * Get the process-wide storage provider, configured from the environment on
 * first use.
 *
 * @throws Error if required environment variables are missing
 */
export function getStorageProvider(): StoreS3 {
  storageProvider ??= new StoreS3(createS3ConfigFromEnv());
  return storageProvider;
}

export function resetStorageProvider(): void {
  storageProvider = null;
}
