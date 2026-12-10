import { useOpsSummary } from '../api/ops.js';
import { formatAge, spendLine } from './ops-view.js';

/** Admin `ops` tab (10 §2): numbers from Koinos for this workspace, loaded on open and on refresh. */
export function OpsTab() {
  const summary = useOpsSummary();
  if (summary.isPending) return <p className="text-sm text-gray-600">Loading…</p>;
  if (summary.isError) {
    return (
      <p role="alert" className="text-sm text-red-700">
        {summary.error.message}
      </p>
    );
  }
  const data = summary.data;
  return (
    <div className="flex flex-col gap-4 text-sm" data-testid="ops-tab">
      <p className="text-gray-600">Numbers from Koinos.</p>
      {data.killSwitch && (
        <p role="status" className="rounded bg-red-50 p-2 text-red-800">
          Model access off
        </p>
      )}
      <div>
        <h2 className="mb-1 font-medium">Spend, this workspace</h2>
        {data.spend.length === 0 && <p className="text-gray-600">No spend recorded.</p>}
        <ul>
          {data.spend.map((row) => (
            <li key={row.day} data-testid="ops-spend-row">
              {row.day}: {spendLine(row)}
            </li>
          ))}
        </ul>
        <p data-testid="ops-global">
          Global limit: {data.globalSpend.state === 'reached' ? 'reached' : 'not reached'}
        </p>
      </div>
      <div>
        <h2 className="mb-1 font-medium">Queues</h2>
        <ul>
          {data.jobs.map((job) => (
            <li key={job.lane} data-testid="ops-lane">
              {job.lane}: {job.queued} queued, oldest {formatAge(job.oldestQueuedAgeS)}, {job.dead}{' '}
              dead
            </li>
          ))}
        </ul>
      </div>
      <div>
        <h2 className="mb-1 font-medium">Runs</h2>
        <p>
          {data.runs.failedLast24h} failed in 24 h, {data.runs.pausedProvider} paused now
        </p>
        <ul>
          {Object.entries(data.runs.byError).map(([error, n]) => (
            <li key={error}>
              {error}: {n}
            </li>
          ))}
        </ul>
      </div>
      <button
        type="button"
        className="self-start underline disabled:opacity-50"
        disabled={summary.isFetching}
        onClick={() => void summary.refetch()}
      >
        Refresh
      </button>
    </div>
  );
}
