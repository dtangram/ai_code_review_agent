import { useState } from 'react';
import type { FormEvent } from 'react';
import { searchCollection } from '../api/client';
import type { ComicResult } from '../api/client';
import { useEnrichment } from '../hooks/useEnrichment';
import { totalPages } from '../utils/paginate';
import styles from './search.module.scss';

interface SearchProps {
  collectionId: string;
}

const Search = ({ collectionId }: SearchProps): JSX.Element => {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<ComicResult[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [searchError, setSearchError] = useState<string | null>(null);
  const {
    enrichmentJob,
    enrichmentError,
    isStarting,
    handleStartEnrichment,
    handleCancelEnrichment,
    resetEnrichment,
  } = useEnrichment(collectionId);

  const runSearch = async (nextPage: number): Promise<void> => {
    setSearchError(null);
    try {
      const { results: found, total: count } = await searchCollection(collectionId, query, nextPage);
      setResults(found);
      setTotal(count);
      setPage(nextPage);
    } catch (err) {
      setSearchError(err instanceof Error ? err.message : 'Search failed.');
    }
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    void runSearch(1);
  };

  return (
    <section className={styles.search} aria-labelledby="search-heading">
      <h2 id="search-heading">Search your collection</h2>

      <form onSubmit={handleSubmit} role="search">
        <label htmlFor="search-input">Title, character or publisher</label>
        <input
          id="search-input"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="e.g. dark 90s Batman"
        />
        <button type="submit">Search</button>
      </form>

      {searchError && <p role="alert" className={styles.error}>{searchError}</p>}

      <ul className={styles.results}>
        {results.map(({ id, title, issueNumber, publisher }) => (
          <li key={id}>
            {title} #{issueNumber} <span className={styles.publisher}>{publisher}</span>
          </li>
        ))}
      </ul>

      {total > 0 && (
        <nav aria-label="Search result pages" className={styles.pager}>
          <button type="button" disabled={page <= 1} onClick={() => void runSearch(page - 1)}>
            Previous
          </button>
          <span>
            Page {page} of {totalPages(total)}
          </span>
          <button type="button" disabled={page >= totalPages(total)} onClick={() => void runSearch(page + 1)}>
            Next
          </button>
        </nav>
      )}

      <section className={styles.enrichmentSection} aria-labelledby="enrich-heading">
        <h3 id="enrich-heading">Fill in missing details</h3>

        {enrichmentError && <p role="alert" className={styles.enrichmentError}>{enrichmentError}</p>}

        {!enrichmentJob && (
          <button type="button" className={styles.enrichButton} onClick={() => void handleStartEnrichment()} disabled={isStarting}>
            Enrich My Collection
          </button>
        )}

        {enrichmentJob && enrichmentJob.status === 'running' && (
          <>
            <progress value={enrichmentJob.processed} max={enrichmentJob.total} />
            <button type="button" className={styles.cancelButton} onClick={() => void handleCancelEnrichment()}>
              Cancel
            </button>
          </>
        )}

        {enrichmentJob && enrichmentJob.status !== 'running' && (
          <>
            <p className={styles.progressText}>
              {enrichmentJob.status === 'completed' && 'Enrichment complete.'}
              {enrichmentJob.status === 'failed' && 'Enrichment failed. Some comics were not updated.'}
              {enrichmentJob.status === 'cancelled' && 'Enrichment cancelled.'}
            </p>
            <button type="button" className={styles.enrichButton} onClick={resetEnrichment}>
              Start New Enrichment
            </button>
          </>
        )}
      </section>
    </section>
  );
};

export default Search;
