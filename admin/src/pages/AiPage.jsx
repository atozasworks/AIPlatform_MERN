import { useEffect, useState } from 'react';
import { api, qs } from '../api.js';
import AnswersChart from '../components/AnswersChart.jsx';
import LiveStatus from '../components/LiveStatus.jsx';
import {
  formatCount,
  formatDuration,
  formatPercent,
  modeLabel,
  modelLabel,
  successRate,
} from '../lib/aiStats.js';

const RANGES = [7, 30, 90];

/**
 * How the AI is doing: its state right now, then how much it was used, how fast
 * it was and how well it did over the chosen days. Figures only: nobody's
 * questions or answers are shown here.
 */
export default function AiPage() {
  const [days, setDays] = useState(7);
  const [usage, setUsage] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    api
      .get(`/admin/ai/usage${qs({ days, offset: -new Date().getTimezoneOffset() })}`)
      .then((data) => {
        if (!cancelled) setUsage(data);
      })
      .catch((e) => {
        if (!cancelled) setError(e.message);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [days]);

  return (
    <div className="ai-page">
      <h1 className="page-title">AI</h1>

      <h2 className="section-title">Right now</h2>
      <LiveStatus />

      <div className="section-head">
        <h2 className="section-title">Usage</h2>
        <div className="segmented" role="group" aria-label="Days shown">
          {RANGES.map((n) => (
            <button key={n} type="button" aria-pressed={n === days} onClick={() => setDays(n)}>
              Last {n} days
            </button>
          ))}
        </div>
      </div>

      {error && <div className="alert">{error}</div>}
      {!usage && loading && <div className="muted">Loading…</div>}
      {usage && (
        // While another range loads, the last figures stay in place, dimmed.
        <div className={loading || error ? 'stale' : undefined} aria-busy={loading}>
          <Usage usage={usage} />
        </div>
      )}
    </div>
  );
}

function Usage({ usage }) {
  const { totals, daily, outcomes, speed, modes, models, range } = usage;
  const rated = totals.likes + totals.dislikes;

  return (
    <>
      <div className="stats">
        <Tile value={formatCount(totals.accountAnswers + totals.guestAnswers)} label="Answers" />
        <Tile value={formatCount(totals.users)} label="Signed-in users" />
        <Tile value={formatCount(totals.tokens)} label="Tokens" />
        <Tile value={successRate(outcomes)} label="Success rate" />
        <Tile
          value={formatPercent(totals.likes, rated)}
          label={`Liked, of ${formatCount(rated)} rated`}
        />
      </div>

      <AnswersChart daily={daily} />

      <div className="panel-grid">
        <Outcomes outcomes={outcomes} from={range.from} />
        <Speed speed={speed} />
      </div>

      <div className="panel-grid">
        <Breakdown title="Answer modes" first="Mode" rows={modes} label={modeLabel} />
        <Breakdown title="Models" first="Model" rows={models} label={modelLabel} />
      </div>
    </>
  );
}

function Tile({ value, label }) {
  return (
    <div className="stat-card">
      <div className="stat-value">{value}</div>
      <div className="stat-label">{label}</div>
    </div>
  );
}

function Outcomes({ outcomes, from }) {
  const rows = [
    ['Completed', outcomes.completed, 'good', '✓'],
    ['Stopped by the user', outcomes.cancelled, 'neutral', '–'],
    ['Failed', outcomes.failed, 'critical', '×'],
    ['Timed out', outcomes.timedOut, 'warning', '!'],
  ];
  const total = rows.reduce((sum, [, count]) => sum + count, 0);
  // Anything earlier was never recorded, so it must not look like "no failures".
  const partial = !outcomes.since || new Date(outcomes.since) > new Date(from);

  return (
    <div className="panel">
      <h3 className="panel-title">How answers ended</h3>
      {total === 0 ? (
        <p className="muted">Nothing recorded yet.</p>
      ) : (
        <ul className="meters">
          {rows.map(([label, count, level, icon]) => (
            <li key={label}>
              <span className="meter-label">
                <span className={`status-icon small ${level}`} aria-hidden>
                  {icon}
                </span>
                {label}
              </span>
              <span className="meter-value">
                {count.toLocaleString('en-US')}{' '}
                <span className="muted">({formatPercent(count, total)})</span>
              </span>
              <span className="meter" aria-hidden>
                <span className={level} style={{ width: `${(count / total) * 100}%` }} />
              </span>
            </li>
          ))}
        </ul>
      )}
      {partial && (
        <p className="note">
          {outcomes.since
            ? `Counted since ${new Date(outcomes.since).toLocaleDateString('en-GB', {
                day: 'numeric',
                month: 'short',
                year: 'numeric',
              })}. Failed, stopped and guest answers were not recorded before that.`
            : 'Failed, stopped and guest answers are recorded from the first answer after this update.'}
        </p>
      )}
    </div>
  );
}

function Speed({ speed }) {
  const rows = [
    ['Waiting in the queue', speed.queueWaitMs],
    ['Until the first word', speed.timeToFirstTokenMs],
    ['Until the whole answer', speed.totalMs],
  ];
  return (
    <div className="panel">
      <h3 className="panel-title">Speed</h3>
      {speed.totalMs.count === 0 ? (
        <p className="muted">Nothing recorded yet.</p>
      ) : (
        <>
          <table className="table figures plain">
            <thead>
              <tr>
                <th>Time</th>
                <th>Typical</th>
                <th>Slow</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(([label, s]) => (
                <tr key={label}>
                  <td>{label}</td>
                  <td>{formatDuration(s.p50)}</td>
                  <td>{formatDuration(s.p95)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="note">
            Half of the answers were faster than &ldquo;typical&rdquo;, and 1 in 20 was slower than
            &ldquo;slow&rdquo;. Both the first word and the whole answer are timed from when the
            answer leaves the queue. Based on {speed.totalMs.count.toLocaleString('en-US')} completed
            answers, the newest first.
          </p>
        </>
      )}
    </div>
  );
}

function Breakdown({ title, first, rows, label }) {
  const most = Math.max(1, ...rows.map((r) => r.answers));
  return (
    <div className="panel">
      <h3 className="panel-title">{title}</h3>
      {rows.length === 0 ? (
        <p className="muted">Nothing recorded yet.</p>
      ) : (
        <table className="table figures plain">
          <thead>
            <tr>
              <th>{first}</th>
              <th>Answers</th>
              <th>Liked</th>
              <th>Disliked</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td className="bar-cell" title={label(r.id)}>
                  {label(r.id)}
                  <span className="bar" style={{ width: `${(r.answers / most) * 100}%` }} aria-hidden />
                </td>
                <td>{r.answers.toLocaleString('en-US')}</td>
                <td>{r.likes.toLocaleString('en-US')}</td>
                <td>{r.dislikes.toLocaleString('en-US')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
