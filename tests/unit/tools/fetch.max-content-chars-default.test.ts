import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { FetchInput, RawFetchResult, ExtractionResult } from '../../../src/types.js';

vi.mock('../../../src/cache/store.js', () => ({
  getCachedContent: vi.fn(() => null),
  cacheContent: vi.fn(),
  isCacheUsable: vi.fn(() => ({ usable: true, stale: false })),
}));

const extractMock = vi.fn();
vi.mock('../../../src/providers/extract-provider.js', () => ({
  getExtractProvider: vi.fn(async () => ({
    name: 'v1' as const,
    extract: extractMock,
  })),
  _resetExtractProviderForTest: vi.fn(),
}));

vi.mock('../../../src/cache/change-detector.js', () => ({
  detectChange: vi.fn(() => ({ changed: false })),
}));

vi.mock('../../../src/logger.js', () => ({
  createLogger: () => ({
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  }),
}));

import { handleFetch } from '../../../src/tools/fetch.js';
import { resetConfig } from '../../../src/config.js';

/** A body with paragraph breaks, large enough that an unbounded fetch keeps it. */
const LONG_MARKDOWN = Array.from(
  { length: 400 },
  (_, i) => `## Section ${i}\n\nParagraph ${i} body content.`,
).join('\n\n');

function mockRouter(): { fetch: ReturnType<typeof vi.fn> } {
  const raw: RawFetchResult = {
    url: 'https://example.com',
    finalUrl: 'https://example.com',
    html: '<html><body><h1>Hello</h1></body></html>',
    contentType: 'text/html',
    statusCode: 200,
    method: 'http',
    headers: {},
  };
  return { fetch: vi.fn().mockResolvedValue(raw) };
}

const extraction: ExtractionResult = {
  title: 'Test Page',
  markdown: LONG_MARKDOWN,
  metadata: {},
  links: [],
  images: [],
  extractor: 'defuddle',
};

describe('fetch max_content_chars operator default', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = { ...originalEnv };
    delete process.env.WIGOLO_FETCH_MAX_CONTENT_CHARS;
    resetConfig();
    vi.clearAllMocks();
    extractMock.mockResolvedValue(extraction);
  });

  afterEach(() => {
    process.env = originalEnv;
    resetConfig();
  });

  it('applies WIGOLO_FETCH_MAX_CONTENT_CHARS when the caller omits max_content_chars', async () => {
    process.env.WIGOLO_FETCH_MAX_CONTENT_CHARS = '1000';
    resetConfig();

    const r = await handleFetch({ url: 'https://example.com' } as FetchInput, mockRouter() as never);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data.markdown!.length).toBeLessThan(1100);
    expect(r.data.markdown!.length).toBeLessThan(LONG_MARKDOWN.length);
  });

  it('lets an explicit max_content_chars override the operator default', async () => {
    process.env.WIGOLO_FETCH_MAX_CONTENT_CHARS = '1000';
    resetConfig();

    const r = await handleFetch(
      { url: 'https://example.com', max_content_chars: 10_000 } as FetchInput,
      mockRouter() as never,
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data.markdown!.length).toBeGreaterThan(1000);
  });

  it('stays unbounded when neither the env var nor the caller sets a limit', async () => {
    const r = await handleFetch({ url: 'https://example.com' } as FetchInput, mockRouter() as never);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data.markdown!.length).toBeGreaterThan(1000);
  });
});
