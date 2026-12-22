import type { MergedSearchResult } from './dedup.js';
import { applyRecencyBoost } from './reranker/recency-boost.js';
import { applyAuthorityBoost } from './reranker/authority-boost.js';
import { applyConsensusBoost } from './reranker/consensus-boost.js';
import { rerankInputText } from './core/rerank-fold.js';
import { getConfig } from '../config.js';
import { createLogger } from '../logger.js';

const log = createLogger('search');

// Legacy search/research/agent ranking combines the cross-encoder score with
// authority and engine-consensus boosts that are defined on a [0, 1] scale.
// Keep the provider's raw logit contract for the core fold (which has its own
// tiering), but calibrate it at this legacy aggregation boundary before those
// boosts and WIGOLO_RELEVANCE_THRESHOLD are applied. A temperature of 8 keeps
// the ms-marco model's common ±10 logit range away from 0 and 1, preserving
// room for the existing +0.20 authority and +0.12 consensus adjustments.
export const LEGACY_RERANK_LOGIT_TEMPERATURE = 8;

export function calibrateLegacyRerankLogit(logit: number): number {
  return 1 / (1 + Math.exp(-logit / LEGACY_RERANK_LOGIT_TEMPERATURE));
}

export async function rerankResults(
  query: string,
  results: MergedSearchResult[],
  opts: { skip?: boolean; useReranker?: boolean; onReranked?: () => void } = {},
): Promise<MergedSearchResult[]> {
  if (opts.skip) return results;
  const config = getConfig();
  if (results.length === 0) return results;

  if (opts.useReranker !== false && (config.reranker === 'onnx' || config.reranker === 'remote')) {
    try {
      const { getRerankProvider } = await import('../providers/rerank-provider.js');
      const provider = await getRerankProvider();
      const candidates = results.map((r, i) => ({
        id: String(i),
        text: rerankInputText(r.title, r.snippet, r.url),
      }));
      const ranked = await provider.rerank(query, candidates);
      const reordered = ranked.map((s) => ({
        ...results[Number(s.id)],
        relevance_score: calibrateLegacyRerankLogit(s.score),
      }));
      const consensusBoosted = applyConsensusBoost(reordered);
      const authorityBoosted = applyAuthorityBoost(query, consensusBoosted);
      const boosted = applyRecencyBoost(query, authorityBoosted);
      boosted.sort((a, b) => b.relevance_score - a.relevance_score);
      opts.onReranked?.();
      return applyThreshold(boosted, config.relevanceThreshold);
    } catch (err) {
      log.warn('Rerank failed, falling back to passthrough', { error: String(err) });
    }
  } else if (opts.useReranker !== false && config.reranker !== 'none') {
    log.warn('Unknown reranker configured, passing through', { reranker: config.reranker });
  }

  const consensusBoosted = applyConsensusBoost(results);
  const authorityBoosted = applyAuthorityBoost(query, consensusBoosted);
  const boosted = applyRecencyBoost(query, authorityBoosted);
  boosted.sort((a, b) => b.relevance_score - a.relevance_score);
  return applyThreshold(boosted, config.relevanceThreshold);
}

function applyThreshold(
  results: MergedSearchResult[],
  threshold: number,
): MergedSearchResult[] {
  if (!threshold || threshold <= 0) return results;
  return results.filter((r) => r.relevance_score >= threshold);
}
