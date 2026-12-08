import { useCallback, useEffect, useState } from 'react';
import { cancelEnrichment, getEnrichmentJob, startEnrichment } from '../api/client';
import type { EnrichmentJob } from '../api/client';

const POLL_INTERVAL_MS = 2000;

const isTerminal = (job: EnrichmentJob): boolean =>
  job.status === 'completed' || job.status === 'failed' || job.status === 'cancelled';

export const useEnrichment = (collectionId: string) => {
  const [enrichmentJob, setEnrichmentJob] = useState<EnrichmentJob | null>(null);
  const [enrichmentError, setEnrichmentError] = useState<string | null>(null);
  const [isStarting, setIsStarting] = useState(false);

  const handleStartEnrichment = useCallback(async (): Promise<void> => {
    setIsStarting(true);
    setEnrichmentError(null);
    try {
      const job = await startEnrichment(collectionId);
      setEnrichmentJob(job);
    } catch (err) {
      setEnrichmentError(err instanceof Error ? err.message : 'Could not start enrichment.');
    } finally {
      setIsStarting(false);
    }
  }, [collectionId]);

  const handleCancelEnrichment = useCallback(async (): Promise<void> => {
    if (!enrichmentJob) return;
    try {
      const job = await cancelEnrichment(enrichmentJob.id);
      setEnrichmentJob(job);
    } catch (err) {
      setEnrichmentError(err instanceof Error ? err.message : 'Could not cancel enrichment.');
    }
  }, [enrichmentJob]);

  const resetEnrichment = useCallback((): void => {
    setEnrichmentJob(null);
    setEnrichmentError(null);
  }, []);

  useEffect(() => {
    if (!enrichmentJob || isTerminal(enrichmentJob)) return undefined;

    const timer = setInterval(async () => {
      try {
        const latest = await getEnrichmentJob(enrichmentJob.id);
        setEnrichmentJob(latest);
      } catch (err) {
        setEnrichmentError(err instanceof Error ? err.message : 'Lost track of the enrichment job.');
      }
    }, POLL_INTERVAL_MS);

    return () => clearInterval(timer);
  }, [enrichmentJob]);

  return {
    enrichmentJob,
    enrichmentError,
    isStarting,
    handleStartEnrichment,
    handleCancelEnrichment,
    resetEnrichment,
  };
};
