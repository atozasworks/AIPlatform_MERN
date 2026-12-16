import { useState } from 'react';
import { axisTicks, formatCount, formatDay, labelEvery } from '../lib/aiStats.js';

const SERIES = [
  { key: 'accountAnswers', label: 'Signed-in users', className: 'series-account' },
  { key: 'guestAnswers', label: 'Guests', className: 'series-guest' },
];

/**
 * Answers per day as stacked columns. A day's figures show on hover, or with
 * the arrow keys once the chart has focus; the table view holds them all.
 *
 * @param {{ daily: Array<{ date: string, accountAnswers: number, guestAnswers: number, users: number, tokens: number }> }} props
 */
export default function AnswersChart({ daily }) {
  const [active, setActive] = useState(null);
  const [asTable, setAsTable] = useState(false);

  const totals = daily.map((d) => d.accountAnswers + d.guestAnswers);
  const ticks = axisTicks(Math.max(0, ...totals));
  const top = ticks.at(-1);
  const every = labelEvery(daily.length);
  // A shorter range may have replaced the one the pointer was on.
  const current = active !== null && active < daily.length ? daily[active] : null;

  function onKeyDown(e) {
    const last = daily.length - 1;
    const next = {
      ArrowLeft: Math.max(0, (active ?? daily.length) - 1),
      ArrowRight: Math.min(last, (active ?? -1) + 1),
      Home: 0,
      End: last,
    }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    setActive(next);
  }

  return (
    <div className="panel">
      <div className="panel-head">
        <h3 className="panel-title">Answers per day</h3>
        <button type="button" className="btn btn-sm" onClick={() => setAsTable((v) => !v)}>
          {asTable ? 'Show chart' : 'Show table'}
        </button>
      </div>
      {asTable ? (
        <DayTable daily={daily} />
      ) : (
        <>
          <div className="legend">
            {SERIES.map((s) => (
              <span key={s.key} className="legend-item">
                <span className={`swatch ${s.className}`} /> {s.label}
              </span>
            ))}
          </div>
          <div className="chart">
            <div className="chart-axis" aria-hidden>
              {ticks.map((t) => (
                <span key={t} style={{ bottom: `${(t / top) * 100}%` }}>
                  {formatCount(t)}
                </span>
              ))}
            </div>
            <div
              className="chart-plot"
              role="group"
              tabIndex={0}
              aria-label={`Answers per day, ${formatDay(daily[0].date)} to ${formatDay(daily.at(-1).date)}. Use the arrow keys to read each day, or show the table.`}
              onKeyDown={onKeyDown}
              onBlur={() => setActive(null)}
              onMouseLeave={() => setActive(null)}
            >
              {ticks.map((t) => (
                <div
                  key={t}
                  className={t === 0 ? 'gridline baseline' : 'gridline'}
                  style={{ bottom: `${(t / top) * 100}%` }}
                />
              ))}
              <div className="columns">
                {daily.map((d, i) => (
                  <div
                    key={d.date}
                    className={i === active ? 'column active' : 'column'}
                    onMouseEnter={() => setActive(i)}
                    onClick={() => setActive(i)}
                  >
                    <div className="stack" style={{ height: `${(totals[i] / top) * 100}%` }}>
                      {SERIES.filter((s) => d[s.key] > 0).map((s) => (
                        <div
                          key={s.key}
                          className={`segment ${s.className}`}
                          style={{ flexGrow: d[s.key] }}
                        />
                      ))}
                    </div>
                  </div>
                ))}
              </div>
              {current && <DayTooltip day={current} index={active} count={daily.length} />}
            </div>
            <div className={every > 1 ? 'chart-days narrow' : 'chart-days'} aria-hidden>
              {daily.map((d, i) => (
                // Counted back from today, so that today always has its label.
                <span key={d.date}>
                  {(daily.length - 1 - i) % every === 0 ? formatDay(d.date) : ''}
                </span>
              ))}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

/** Opens toward the middle of the chart, beside the day it describes. */
function DayTooltip({ day, index, count }) {
  const side =
    index < count / 2
      ? { left: `${((index + 1) / count) * 100}%` }
      : { right: `${((count - index) / count) * 100}%` };
  return (
    <div className="tooltip" role="status" style={side}>
      <div className="tooltip-title">
        {formatDay(day.date, { weekday: 'short', day: 'numeric', month: 'short' })}
      </div>
      {SERIES.map((s) => (
        <div key={s.key} className="tooltip-row">
          <span className={`line-key ${s.className}`} />
          <strong>{day[s.key].toLocaleString('en-US')}</strong> {s.label}
        </div>
      ))}
      <div className="tooltip-more">
        {day.users.toLocaleString('en-US')} signed-in {day.users === 1 ? 'user' : 'users'} ·{' '}
        {formatCount(day.tokens)} tokens
      </div>
    </div>
  );
}

function DayTable({ daily }) {
  const number = (n) => n.toLocaleString('en-US');
  return (
    <div className="table-wrap chart-table">
      <table className="table figures">
        <thead>
          <tr>
            <th>Day</th>
            <th>Answers to signed-in users</th>
            <th>Answers to guests</th>
            <th>Signed-in users</th>
            <th>Tokens</th>
          </tr>
        </thead>
        <tbody>
          {[...daily].reverse().map((d) => (
            <tr key={d.date}>
              <td>{formatDay(d.date, { day: 'numeric', month: 'short', year: 'numeric' })}</td>
              <td>{number(d.accountAnswers)}</td>
              <td>{number(d.guestAnswers)}</td>
              <td>{number(d.users)}</td>
              <td>{number(d.tokens)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
