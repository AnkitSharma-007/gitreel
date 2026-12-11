/**
 * `pnpm fixtures:capture <login> [--out <dir>]`: records one live Wrapped response,
 * anonymizes it and writes it to `fixtures/github/fixture-captured-N.json` (plan §8.3).
 * It is one of the only two commands allowed to call the live GitHub API (AGENTS.md).
 *
 * Anonymization (`anonymizeEnvelope`):
 * - login → `fixture-captured-N`; profile URL and avatar URL rebuilt from it;
 * - display name → `Captured <hash>` (null stays null); `databaseId` → synthetic;
 * - account creation time truncated to the day;
 * - every repository owner and name hashed (`fixture-owner-<hash>/repo-<hash>`, or
 *   `fixture-captured-N/repo-<hash>` for the user's own repos), URLs rebuilt;
 * - GraphQL `errors` dropped.
 *
 * Hashes are salted with fresh random bytes per run, so names cannot be recovered by
 * hashing known repository names. The contribution calendar and counts are kept: they
 * are the point of the fixture. Only commit captures of people who agreed to it.
 */
import { randomBytes, createHash } from 'node:crypto';
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { TARGET_YEAR } from '../src/config/app';
import { isWrappedError } from '../src/core/errors';
import type { RawGraphQLEnvelope, RawUserOwner, RawWrappedResponse } from '../src/core/raw';
import { isUserOwner } from '../src/core/raw';
import { isValidLogin, normalizeLogin } from '../src/core/username';
import { LiveGitHubSource } from '../src/server/github/live-source';
import {
  createPoolTokenProviderFromEnv,
  type GitHubTokenEnv,
} from '../src/server/github/token-provider';
import { serializeFixture } from './gen-fixtures';
import { installRedaction, loadLocalEnv, registerEnvSecrets } from './github-check';

export const CAPTURED_PREFIX = 'fixture-captured-';
const CAPTURED_DATABASE_ID_BASE = 800_000_000;

export interface AnonymizeOptions {
  /** N in `fixture-captured-N`. */
  index: number;
  /** Random salt for the hashes (fresh per run). */
  salt: string;
}

/** Next free N, given the existing file names in the fixtures directory. */
export function nextCaptureIndex(fileNames: readonly string[]): number {
  let max = 0;
  const re = new RegExp(`^${CAPTURED_PREFIX}(\\d+)\\.json$`);
  for (const f of fileNames) {
    const m = re.exec(f);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return max + 1;
}

/** Returns an anonymized copy of a captured envelope. The input is not modified. */
export function anonymizeEnvelope(
  envelope: RawGraphQLEnvelope,
  { index, salt }: AnonymizeOptions,
): RawGraphQLEnvelope {
  const data = envelope.data;
  if (!data) return { data: null };
  if (!isUserOwner(data.owner)) {
    throw new Error('only User owners can be captured as fixtures');
  }
  const hash = (value: string) =>
    createHash('sha256').update(salt).update('\0').update(value).digest('hex').slice(0, 10);

  const owner = data.owner;
  const login = `${CAPTURED_PREFIX}${index}`;
  const ownLogin = normalizeLogin(owner.login);

  const repoName = (nameWithOwner: string): string => {
    const slash = nameWithOwner.indexOf('/');
    const repoOwner = slash >= 0 ? nameWithOwner.slice(0, slash) : '';
    // The repo name is hashed together with its owner, so equal names in different
    // owners stay distinct.
    const newOwner =
      repoOwner.toLowerCase() === ownLogin
        ? login
        : `fixture-owner-${hash(repoOwner.toLowerCase())}`;
    return `${newOwner}/repo-${hash(nameWithOwner.toLowerCase())}`;
  };

  const cc = owner.contributionsCollection;
  const created = new Date(owner.createdAt);
  const createdDay = Number.isNaN(created.getTime())
    ? owner.createdAt
    : `${created.toISOString().slice(0, 10)}T00:00:00Z`;

  const anonOwner: RawUserOwner = {
    __typename: 'User',
    login,
    databaseId: CAPTURED_DATABASE_ID_BASE + index,
    name:
      owner.name === null || owner.name.trim() === ''
        ? null
        : `Captured ${hash(owner.name).slice(0, 6)}`,
    avatarUrl: `https://avatars.invalid/${login}.png`,
    url: `https://github.com/${login}`,
    createdAt: createdDay,
    contributionsCollection: {
      ...cc,
      contributionCalendar: {
        totalContributions: cc.contributionCalendar.totalContributions,
        weeks: cc.contributionCalendar.weeks.map((w) => ({
          contributionDays: w.contributionDays.map((d) => ({
            date: d.date,
            weekday: d.weekday,
            contributionCount: d.contributionCount,
          })),
        })),
      },
      commitContributionsByRepository: cc.commitContributionsByRepository.map((r) => {
        const nameWithOwner = repoName(r.repository.nameWithOwner);
        return {
          contributions: { totalCount: r.contributions.totalCount },
          repository: {
            ...r.repository,
            nameWithOwner,
            url: `https://github.com/${nameWithOwner}`,
          },
        };
      }),
      pullRequestReviewContributionsByRepository: cc.pullRequestReviewContributionsByRepository.map(
        (r) => ({
          contributions: { totalCount: r.contributions.totalCount },
          repository: { nameWithOwner: repoName(r.repository.nameWithOwner) },
        }),
      ),
    },
  };

  const anonData: RawWrappedResponse = {
    rateLimit: data.rateLimit,
    owner: anonOwner,
    mergedPRs: { issueCount: data.mergedPRs.issueCount },
  };
  return { data: anonData };
}

function parseArgs(argv: string[]): { login: string; out: string } {
  const outIdx = argv.indexOf('--out');
  const out = outIdx >= 0 ? argv[outIdx + 1] : undefined;
  if (outIdx >= 0 && !out) throw new Error('--out needs a directory');
  const login = argv.find((a, i) => !a.startsWith('--') && (outIdx < 0 || i !== outIdx + 1));
  if (!login || !isValidLogin(login)) {
    throw new Error('usage: pnpm fixtures:capture <github-login> [--out <dir>]');
  }
  const root = fileURLToPath(new URL('..', import.meta.url));
  return { login, out: resolve(out ?? join(root, 'fixtures', 'github')) };
}

async function main(): Promise<number> {
  const redaction = installRedaction();
  loadLocalEnv();
  const env = process.env as GitHubTokenEnv;
  registerEnvSecrets(redaction.register, env);

  const { login, out } = parseArgs(process.argv.slice(2));
  const pool = createPoolTokenProviderFromEnv(env);
  const now = new Date();

  let raw: RawWrappedResponse;
  try {
    raw = await new LiveGitHubSource().fetchRaw(login, TARGET_YEAR, pool, { now });
  } catch (e) {
    console.error(
      isWrappedError(e)
        ? `capture failed: ${e.code}: ${e.message}`
        : `capture failed: ${(e as Error).message}`,
    );
    return 1;
  }

  mkdirSync(out, { recursive: true });
  const index = nextCaptureIndex(readdirSync(out));
  const anonymized = anonymizeEnvelope(
    { data: raw },
    { index, salt: randomBytes(16).toString('hex') },
  );
  const file = join(out, `${CAPTURED_PREFIX}${index}.json`);
  writeFileSync(file, serializeFixture(anonymized), { flag: 'wx' });
  console.log(
    `fixtures:capture wrote ${relative(process.cwd(), file)} ` +
      `(rateLimit.cost ${raw.rateLimit?.cost ?? '?'}, ${TARGET_YEAR} through ${now.toISOString().slice(0, 10)})`,
  );
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().then(
    (code) => process.exit(code),
    (e: unknown) => {
      console.error(`fixtures:capture: ${(e as Error)?.message ?? 'unknown error'}`);
      process.exit(1);
    },
  );
}
