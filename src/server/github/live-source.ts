/**
 * Live GitHub GraphQL source. STUB: P04 replaces this file with the real
 * implementation (query, client, token pool).
 */
import 'server-only';
import type { RawWrappedResponse } from '@/core/raw';
import type { WrappedDataSource } from '../contracts';

export class LiveGitHubSource implements WrappedDataSource {
  readonly kind = 'live' as const;

  async fetchRaw(): Promise<RawWrappedResponse> {
    throw new Error('LiveGitHubSource: not implemented (P04)');
  }
}
