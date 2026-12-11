import { useOpsSummary } from '../api/ops.js';
import { Button, Card, SectionHeader } from '../ui/index.js';
import { formatAge, spendLine } from './ops-view.js';

/** Admin `ops` tab (10 §2): numbers from Koinos for this workspace, loaded on open and on refresh. */
export function OpsTab() {
  const summary = useOpsSummary();
  if (summary.isPending) return <p className="text-sm text-ink-muted">Loading…</p>;
  if (summary.isError) {
    return (
      <p role="alert" className="text-sm text-danger-ink">
        {summary.error.message}
      </p>
    );
  }
  const data = summary.data;
  const queued = data.jobs.reduce((n, job) => n + job.queued, 0);
  const dead = data.jobs.reduce((n, job) => n + job.dead, 0);
  return (
    <div className="flex flex-col gap-5 text-sm" data-testid="ops-tab">
      <p className="text-ink-muted">Numbers from Koinos.</p>
      {data.killSwitch && (
        <p role="status" className="rounded-card bg-danger-soft p-3 font-medium text-danger-ink">
          Model access off
        </p>
      )}
      <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Queued jobs" value={queued} />
        <Stat label="Dead jobs" value={dead} warn={dead > 0} />
        <Stat
          label="Runs failed, 24 h"
          value={data.runs.failedLast24h}
          warn={data.runs.failedLast24h > 0}
        />
        <Stat label="Runs paused now" value={data.runs.pausedProvider} />
      </dl>
      <div className="flex flex-col gap-2">
        <SectionHeader title="Spend, this workspace" />
        <Card className="p-3">
          {data.spend.length === 0 && <p className="text-ink-muted">No spend recorded.</p>}
          <ul>
            {data.spend.map((row) => (
              <li key={row.day} data-testid="ops-spend-row" className="text-ink">
                {row.day}: {spendLine(row)}
              </li>
            ))}
          </ul>
          <p data-testid="ops-global" className="mt-2 font-medium text-ink-strong">
            Global limit: {data.globalSpend.state === 'reached' ? 'reached' : 'not reached'}
          </p>
        </Card>
      </div>
      <div className="flex flex-col gap-2">
        <SectionHeader title="Queues" />
        <Card className="p-3">
          <ul className="flex flex-col gap-1">
            {data.jobs.map((job) => (
              <li key={job.lane} data-testid="ops-lane" className="text-ink">
                {job.lane}: {job.queued} queued, oldest {formatAge(job.oldestQueuedAgeS)},{' '}
                {job.dead} dead
              </li>
            ))}
          </ul>
        </Card>
      </div>
      <div className="flex flex-col gap-2">
        <SectionHeader title="Runs" />
        <Card className="p-3 text-ink">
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
        </Card>
      </div>
      <Button
        className="self-start"
        loading={summary.isFetching}
        onClick={() => void summary.refetch()}
      >
        Refresh
      </Button>
    </div>
  );
}

function Stat({ label, value, warn = false }: { label: string; value: number; warn?: boolean }) {
  return (
    <Card className="p-3">
      <dt className="text-xs text-ink-muted">{label}</dt>
      <dd
        className={`mt-1 text-2xl font-semibold tabular-nums ${warn ? 'text-danger-ink' : 'text-ink-strong'}`}
      >
        {value}
      </dd>
    </Card>
  );
}
