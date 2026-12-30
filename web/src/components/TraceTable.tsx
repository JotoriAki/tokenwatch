import { AlertTriangle, Play, Search } from 'lucide-react';
import type { Provider, TraceRecord, TraceStatus } from '../types';
import {
  formatLatency,
  formatTime,
  formatTokens,
  formatUsd,
  providerLabel,
  shortAlertLabel,
} from '../utils/format';

interface TraceTableProps {
  traces: TraceRecord[];
  search: string;
  onSearchChange: (val: string) => void;
  providerFilter: Provider | 'all';
  onProviderChange: (val: Provider | 'all') => void;
  statusFilter: TraceStatus | 'all';
  onStatusChange: (val: TraceStatus | 'all') => void;
  alertsOnly: boolean;
  onAlertsOnlyChange: (val: boolean) => void;
  sessionFilter: string;
  onClearSessionFilter: () => void;
  onSelectTrace: (trace: TraceRecord) => void;
  showFilters?: boolean;
  limit?: number;
  title?: string;
  onStartDemo?: () => void;
  onViewAll?: () => void;
}

function providerDotColor(provider: Provider): string {
  if (provider === 'openai') return 'var(--openai)';
  if (provider === 'anthropic') return 'var(--anthropic)';
  if (provider === 'gemini') return 'var(--gemini)';
  return 'var(--unknown)';
}

export function TraceTable({
  traces,
  search,
  onSearchChange,
  providerFilter,
  onProviderChange,
  statusFilter,
  onStatusChange,
  alertsOnly,
  onAlertsOnlyChange,
  sessionFilter,
  onClearSessionFilter,
  onSelectTrace,
  showFilters = true,
  limit,
  title = 'Live Traces',
  onStartDemo,
  onViewAll,
}: TraceTableProps) {
  const visible = limit ? traces.slice(0, limit) : traces;

  return (
    <div className="panel">
      <div className="panel-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <span className="panel-title">{title}</span>
          <span className="badge badge-neutral mono">{traces.length}</span>
          {sessionFilter && (
            <button
              type="button"
              className="badge badge-cache mono"
              style={{ border: 'none', cursor: 'pointer' }}
              onClick={onClearSessionFilter}
              title="Click to clear session filter"
            >
              session: {sessionFilter} ×
            </button>
          )}
        </div>
        {onViewAll && traces.length > 0 && (
          <button className="btn" onClick={onViewAll}>
            View all traces
          </button>
        )}
      </div>

      {showFilters && (
        <div className="filter-bar">
          <div className="search-input-wrap">
            <Search size={14} className="search-icon" />
            <input
              type="text"
              className="input search-input"
              placeholder="Search model, session, tool call, or block reason..."
              value={search}
              onChange={(e) => onSearchChange(e.target.value)}
            />
          </div>

          <select
            className="select"
            aria-label="Filter by provider"
            value={providerFilter}
            onChange={(e) => onProviderChange(e.target.value as Provider | 'all')}
          >
            <option value="all">All providers</option>
            <option value="openai">OpenAI</option>
            <option value="anthropic">Anthropic</option>
            <option value="gemini">Gemini</option>
          </select>

          <select
            className="select"
            aria-label="Filter by status"
            value={statusFilter}
            onChange={(e) => onStatusChange(e.target.value as TraceStatus | 'all')}
          >
            <option value="all">All statuses</option>
            <option value="ok">OK (2xx)</option>
            <option value="blocked">Blocked (429)</option>
            <option value="error">Error</option>
          </select>

          <button
            type="button"
            className={`toggle-chip ${alertsOnly ? 'active' : ''}`}
            onClick={() => onAlertsOnlyChange(!alertsOnly)}
          >
            <AlertTriangle size={13} />
            Alerts only
          </button>
        </div>
      )}

      {visible.length === 0 ? (
        <div className="empty-state">
          <div className="empty-state-icon">
            <Search size={20} />
          </div>
          <h3>{traces.length === 0 ? 'No LLM traffic captured yet' : 'No matching traces'}</h3>
          <p>
            {traces.length === 0
              ? 'Point your OpenAI, Anthropic, or Gemini base URL at this proxy — or launch the live multi-agent demo to watch streaming traces and the circuit breaker in action.'
              : 'Try clearing your search or status filters to inspect all recorded requests.'}
          </p>
          {traces.length === 0 && onStartDemo && (
            <button className="btn btn-primary" style={{ marginTop: 6 }} onClick={onStartDemo}>
              <Play size={13} />
              Launch Live Demo
            </button>
          )}
        </div>
      ) : (
        <div className="table-wrap">
          <table className="trace-table">
            <thead>
              <tr>
                <th>Time</th>
                <th>Status</th>
                <th>Provider</th>
                <th>Model</th>
                <th>Session</th>
                <th className="right">Tokens (In / Out)</th>
                <th className="right">Cost</th>
                <th className="right">Latency</th>
                <th>Signals</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((t) => {
                const cachePct =
                  t.usage.inputTokens > 0 && t.usage.cachedInputTokens > 0
                    ? Math.round((t.usage.cachedInputTokens / t.usage.inputTokens) * 100)
                    : 0;
                return (
                  <tr
                    key={t.id}
                    className={t.status === 'blocked' ? 'row-blocked' : undefined}
                    onClick={() => onSelectTrace(t)}
                  >
                    <td className="mono" style={{ color: 'var(--text-muted)' }}>
                      {formatTime(t.timestamp)}
                    </td>
                    <td>
                      {t.status === 'ok' && <span className="badge badge-ok mono">OK {t.httpStatus}</span>}
                      {t.status === 'blocked' && <span className="badge badge-blocked mono">BLOCK 429</span>}
                      {t.status === 'error' && <span className="badge badge-error mono">ERR {t.httpStatus}</span>}
                    </td>
                    <td>
                      <span className="badge badge-provider">
                        <span
                          className="provider-dot"
                          style={{ background: providerDotColor(t.provider) }}
                        />
                        {providerLabel(t.provider)}
                      </span>
                    </td>
                    <td className="mono" style={{ fontWeight: 500 }}>
                      {t.model}
                      {t.streaming && (
                        <span
                          style={{ marginLeft: 6, fontSize: 10, color: 'var(--accent)', fontWeight: 600 }}
                          title="Streaming SSE"
                        >
                          SSE
                        </span>
                      )}
                    </td>
                    <td className="mono" style={{ color: 'var(--text-secondary)' }}>
                      {t.sessionId}
                    </td>
                    <td className="right mono">
                      <span>{formatTokens(t.usage.inputTokens)}</span>
                      <span style={{ color: 'var(--text-muted)' }}> / </span>
                      <span>{formatTokens(t.usage.outputTokens)}</span>
                      {cachePct > 0 && (
                        <span className="badge badge-cache" style={{ marginLeft: 6 }}>
                          {cachePct}%
                        </span>
                      )}
                    </td>
                    <td className="right mono" style={{ fontWeight: 600 }}>
                      {t.status === 'blocked' ? (
                        <span style={{ color: 'var(--emerald)' }}>
                          saved {formatUsd(t.savedUsd ?? 0)}
                        </span>
                      ) : (
                        formatUsd(t.cost.totalUsd)
                      )}
                    </td>
                    <td className="right mono" style={{ color: 'var(--text-secondary)' }}>
                      {formatLatency(t.latencyMs)}
                      {t.ttftMs ? (
                        <div style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
                          ttft {formatLatency(t.ttftMs)}
                        </div>
                      ) : null}
                    </td>
                    <td>
                      <div style={{ display: 'flex', gap: 5, alignItems: 'center' }}>
                        {t.alerts.slice(0, 2).map((a, idx) => (
                          <span
                            key={`${t.id}-a-${idx}`}
                            className={`badge ${a.severity === 'critical' ? 'badge-critical' : 'badge-warning'} mono`}
                            title={a.message}
                          >
                            {shortAlertLabel(a.code)}
                          </span>
                        ))}
                        {t.alerts.length === 0 && t.toolCalls.length > 0 && (
                          <span className="badge badge-neutral mono" title={t.toolCalls.join(', ')}>
                            {t.toolCalls.length} tool{t.toolCalls.length > 1 ? 's' : ''}
                          </span>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
