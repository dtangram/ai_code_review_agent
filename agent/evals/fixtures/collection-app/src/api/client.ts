export type EnrichmentStatus = 'running' | 'completed' | 'failed' | 'cancelled';

export interface EnrichmentJob {
  id: string;
  status: EnrichmentStatus;
  processed: number;
  total: number;
}

export interface ComicResult {
  id: string;
  title: string;
  issueNumber: number;
  publisher: string;
}

const BASE_URL = '/api';

const request = async <T>(path: string, init?: RequestInit): Promise<T> => {
  const response = await fetch(`${BASE_URL}${path}`, {
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    ...init,
  });
  if (!response.ok) {
    throw new Error(`Request to ${path} failed (${response.status})`);
  }
  return (await response.json()) as T;
};

export const startEnrichment = (collectionId: string): Promise<EnrichmentJob> =>
  request<EnrichmentJob>(`/collections/${collectionId}/enrich`, { method: 'POST' });

export const getEnrichmentJob = (jobId: string): Promise<EnrichmentJob> =>
  request<EnrichmentJob>(`/enrichment-jobs/${jobId}`);

export const cancelEnrichment = (jobId: string): Promise<EnrichmentJob> =>
  request<EnrichmentJob>(`/enrichment-jobs/${jobId}/cancel`, { method: 'POST' });

export const searchCollection = (
  collectionId: string,
  query: string,
  page = 1
): Promise<{ results: ComicResult[]; total: number }> =>
  request(`/collections/${collectionId}/search?q=${encodeURIComponent(query)}&page=${page}`);
