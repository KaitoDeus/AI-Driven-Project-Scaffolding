import type { RunStore } from '@aipso/core/team';
import type { z } from 'zod';
import { AipsoStore, AipsoStoreError } from '../store/aipso-store.js';

/** Kho .aipso/ cho Agent tổng: chưa có file thì trả null thay vì ném lỗi. */
export function createRunStore(store: AipsoStore): RunStore {
  return {
    async read<T>(rel: string, schema: z.ZodType<T>): Promise<T | null> {
      try {
        return await store.readJson(rel, schema);
      } catch (e) {
        if (e instanceof AipsoStoreError && e.code === 'NOT_FOUND') return null;
        throw e;
      }
    },
    write: (rel, data) => store.writeJson(rel, data),
    append: (rel, line) => store.appendJsonl(rel, line),
    list: (relDir) => store.list(relDir),
  };
}
