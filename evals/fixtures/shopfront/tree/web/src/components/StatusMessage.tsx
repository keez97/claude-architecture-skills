interface Props {
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
}

// One place for the "loading" and "that did not work" states of a page.
export function StatusMessage({ loading, error, onRetry }: Props) {
  if (error) {
    return (
      <div className="status status-error" role="alert">
        <p>{error}</p>
        {onRetry && (
          <button type="button" onClick={onRetry}>
            Try again
          </button>
        )}
      </div>
    );
  }
  if (loading) {
    return (
      <div className="status" role="status">
        Loading…
      </div>
    );
  }
  return null;
}
