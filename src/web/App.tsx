import { useState, type ReactNode } from 'react';
import type { Dashboard } from '../server/view.js';
import { clock, duration, label } from './format.js';
import { useLiveDashboard, useRuns, type Connection, type RunOption } from './live.js';

export function App() {
  const runs = useRuns();
  // '' = follow the newest run as new runs appear.
  const [selected, setSelected] = useState('');
  const runId = selected || runs[0]?.run_id || null;
  const { dashboard, connection } = useLiveDashboard(runId);

  return (
    <main>
      <header>
        <h1>Call center</h1>
        <RunSelector runs={runs} selected={selected} onSelect={setSelected} />
        <ConnectionBadge connection={runId ? connection : 'connecting'} />
      </header>
      {!runId && <p className="muted">No runs yet. Start the simulator.</p>}
      {runId && !dashboard && <p className="muted">Loading {runId}…</p>}
      {dashboard && <RunView d={dashboard} />}
    </main>
  );
}

function RunSelector(props: {
  runs: RunOption[];
  selected: string;
  onSelect: (runId: string) => void;
}) {
  const { runs, selected, onSelect } = props;
  return (
    <select value={selected} onChange={(e) => onSelect(e.target.value)} aria-label="Run">
      <option value="">Newest run{runs[0] ? ` (${runs[0].run_id})` : ''}</option>
      {runs.map((r) => (
        <option key={r.run_id} value={r.run_id}>
          {r.run_id} · {r.events} events
        </option>
      ))}
    </select>
  );
}

function ConnectionBadge({ connection }: { connection: Connection }) {
  return <span className={`badge conn-${connection}`}>{connection}</span>;
}

function RunView({ d }: { d: Dashboard }) {
  const s = d.stats;
  // Only alert once there is something to measure: before that, 0% means "no data".
  const slaBreached = s.answered + s.abandoned > 0 && s.sla_percent < d.sla_threshold_percent;

  return (
    <>
      {slaBreached && (
        <div className="banner" role="alert">
          Service level {s.sla_percent}% is below the {d.sla_threshold_percent}% target
        </div>
      )}
      <p className="muted">Run clock {clock(d.now_ms)} UTC</p>

      <section className="cards">
        <Card title="Waiting" value={s.waiting} />
        <Card title="In progress" value={s.in_progress} />
        <Card title="Answered" value={s.answered} />
        <Card title="Abandoned" value={s.abandoned} />
        <Card title="Total calls" value={s.total_calls} />
        <Card title="Avg wait" value={`${s.avg_wait_seconds}s`} />
        <Card title="SLA (≤ 20s)" value={`${s.sla_percent}%`} alert={slaBreached} />
      </section>

      <div className="grid">
        <section>
          <h2>Waiting calls</h2>
          <Table
            head={['Call', 'From', 'Queue', 'Waited']}
            rows={d.waiting.map((c) => [
              c.call_id,
              c.from ?? '—',
              c.queue ?? '—',
              duration(c.wait_ms),
            ])}
            empty="Nobody waiting"
          />
        </section>

        <section>
          <h2>
            Agents{' '}
            <span className="muted small">
              {Object.entries(s.agents)
                .map(([status, n]) => `${n} ${label(status)}`)
                .join(' · ')}
            </span>
          </h2>
          <Table
            head={['Agent', 'Status', 'For']}
            rows={d.agents.map((a) => [
              `${a.name} (${a.agent_id})`,
              <span className={`badge status-${a.status}`}>{label(a.status)}</span>,
              duration(d.now_ms === null ? null : d.now_ms - a.since_ms),
            ])}
            empty="No agents reported"
          />
        </section>

        <section className="wide">
          <h2>Recent calls</h2>
          <Table
            head={['Call', 'Outcome', 'Agent', 'Wait', 'At']}
            rows={d.recent.map((c) => [
              c.call_id,
              <span className={`badge outcome-${c.outcome}`}>{label(c.outcome)}</span>,
              c.agent_id ?? '—',
              duration(c.wait_ms),
              clock(c.at_ms),
            ])}
            empty="No answered or ended calls yet"
          />
        </section>
      </div>
    </>
  );
}

function Card(props: { title: string; value: string | number; alert?: boolean }) {
  return (
    <div className={props.alert ? 'card alert' : 'card'}>
      <div className="card-title">{props.title}</div>
      <div className="card-value">{props.value}</div>
    </div>
  );
}

function Table(props: { head: string[]; rows: ReactNode[][]; empty: string }) {
  if (props.rows.length === 0) return <p className="muted">{props.empty}</p>;
  return (
    <table>
      <thead>
        <tr>
          {props.head.map((h) => (
            <th key={h}>{h}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {props.rows.map((row, i) => (
          <tr key={i}>
            {row.map((cell, j) => (
              <td key={j}>{cell}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
