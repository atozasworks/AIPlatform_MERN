import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api.js';

const REFRESH_MS = 15_000;

/** Whether the AI is working right now, with the switch that stops the queue. */
export default function LiveStatus() {
  const [status, setStatus] = useState(null);
  const [error, setError] = useState('');
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const alive = useRef(true);

  const load = useCallback(async () => {
    try {
      const next = await api.get('/admin/ai/status');
      if (!alive.current) return;
      setStatus(next);
      setError('');
    } catch (e) {
      if (alive.current) setError(e.message);
    }
  }, []);

  useEffect(() => {
    alive.current = true;
    load();
    // A tab left open in the background must not keep probing the server.
    const timer = setInterval(() => {
      if (!document.hidden) load();
    }, REFRESH_MS);
    return () => {
      alive.current = false;
      clearInterval(timer);
    };
  }, [load]);

  async function setPaused(paused) {
    setBusy(true);
    try {
      await api.post(`/admin/ai/queue/${paused ? 'pause' : 'resume'}`);
      setAsking(false);
      await load();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  if (!status) {
    return error ? <div className="alert">{error}</div> : <div className="muted">Loading…</div>;
  }

  const { checks = {}, breaker = {}, inference = {}, system = {}, webRetrieval = {} } = status;
  const queue = status.queue || {};
  const paused = Boolean(queue.paused);
  const number = (n) => (typeof n === 'number' ? n.toLocaleString('en-US') : '—');

  return (
    <div className="panel">
      {error && <div className="alert">{error}</div>}
      <div className="status-row">
        <Status ok={checks.inference?.ok} label="AI model" bad="Not answering" />
        <Status
          ok={!paused && breaker.state !== 'open'}
          warn
          label="Queue"
          good="Running"
          bad={paused ? 'Paused' : 'Held back after repeated failures'}
        />
        <Status ok={checks.mongo?.ok} label="Database" />
        <Status ok={checks.redis?.ok} label="Redis" />
        {checks.embeddings?.enabled !== false && (
          <Status ok={checks.embeddings?.ok} warn label="Document search" bad="By keywords only" />
        )}
        {webRetrieval.enabled && <Status ok={webRetrieval.search?.ok} warn label="Web search" />}
      </div>

      <div className="stats live-stats">
        <Figure value={number(queue.waiting)} label="Waiting in the queue" />
        <Figure
          value={number(queue.active)}
          label={`Being answered now, of ${number(inference.workerConcurrency)} at once`}
        />
        <Figure
          value={system.memory ? `${Math.round(system.memory.usedPercent)}%` : '—'}
          label="Server memory in use"
        />
        {/* Windows reports no load average; the live server does. */}
        {typeof system.loadPerCore === 'number' && (
          <Figure value={`${Math.round(system.loadPerCore * 100)}%`} label="Processor load, last minute" />
        )}
      </div>

      {inference.models?.length > 0 && (
        <p className="muted model-line">
          Models:{' '}
          {inference.models
            .map((m) => `${m.id}${m.available ? '' : ' (not available)'}`)
            .join(' · ')}
        </p>
      )}

      {paused && (
        <button
          type="button"
          className="btn btn-primary"
          disabled={busy}
          onClick={() => setPaused(false)}
        >
          {busy ? 'Resuming…' : 'Resume queue'}
        </button>
      )}
      {!paused && !asking && (
        <button type="button" className="btn" onClick={() => setAsking(true)}>
          Pause queue…
        </button>
      )}
      {!paused && asking && (
        <div className="confirm" role="alertdialog" aria-label="Pause the queue?">
          <span>
            New questions from every user will wait, and those that wait too long are dropped.
            Answers already being written will finish.
          </span>
          <button
            type="button"
            className="btn btn-danger"
            disabled={busy}
            onClick={() => setPaused(true)}
          >
            {busy ? 'Pausing…' : 'Pause for everyone'}
          </button>
          <button
            type="button"
            className="btn btn-ghost"
            disabled={busy}
            onClick={() => setAsking(false)}
          >
            Cancel
          </button>
        </div>
      )}
    </div>
  );
}

function Figure({ value, label }) {
  return (
    <div>
      <div className="figure-value">{value}</div>
      <div className="stat-label">{label}</div>
    </div>
  );
}

/** A state is always an icon and words, never a colour alone. */
function Status({ ok, warn = false, label, good = 'Working', bad = 'Not working' }) {
  const level = ok ? 'good' : warn ? 'warning' : 'critical';
  return (
    <div className="status">
      <span className={`status-icon ${level}`} aria-hidden>
        {ok ? '✓' : '!'}
      </span>
      <span>
        <span className="status-label">{label}</span>
        <span className="status-text">{ok ? good : bad}</span>
      </span>
    </div>
  );
}
