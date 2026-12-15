"use client";

type Props = {
  /** What went wrong, from `useApi`. Without it this is the spinner. */
  error?: string | null;
  /** A retry is under way: show the spinner rather than the old error. */
  loading?: boolean;
  retry?: () => void;
};

/** A page's placeholder until its data arrives; if loading failed, what went wrong and a way to try again. */
export default function Loading({ error, loading, retry }: Props) {
  if (!error || loading) return <div className="loading">Loading…</div>;
  return (
    <div className="empty-state" role="alert">
      <div className="empty-state-title">Couldn’t load this page</div>
      <div className="empty-state-desc">{error}</div>
      {retry && <button className="btn-secondary" onClick={() => retry()}>Try again</button>}
    </div>
  );
}
