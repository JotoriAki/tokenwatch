import { useState } from 'react';
import type { Provider, StatsSummary } from '../types';
import { formatRelativeTime, formatTokens, formatUsd, providerLabel } from '../utils/format';

function providerColor(provider: Provider): string {
  if (provider === 'openai') return 'var(--openai)';
  if (provider === 'anthropic') return 'var(--anthropic)';
  if (provider === 'gemini') return 'var(--gemini)';
  return 'var(--unknown)';
}

interface SpendChartsProps {
  stats: StatsSummary;
  onSelectSession: (sessionId: string) => void;
}

export function SpendCharts({ stats, onSelectSession }: SpendChartsProps) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const buckets = stats.timeseries;

  const maxSpend = Math.max(
    0.001,
    ...buckets.map((b) => b.spendUsd),
  );
  const maxReqs = Math.max(1, ...buckets.map((b) => b.requests));

  const chartW = 680;
  const chartH = 190;
  const padL = 48;
  const padR = 16;
  const padT = 18;
  const padB = 30;
  const plotW = chartW - padL - padR;
  const plotH = chartH - padT - padB;

  const barStep = buckets.length > 0 ? plotW / buckets.length : plotW;
  const barW = Math.max(6, Math.min(28, barStep * 0.62));

  const linePoints = buckets
    .map((b, i) => {
      const x = padL + i * barStep + barStep / 2;
      const y = padT + plotH - (b.spendUsd / maxSpend) * plotH;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  const areaPath =
    buckets.length > 0
      ? `M ${(padL + barStep / 2).toFixed(1)},${(padT + plotH).toFixed(1)} ` +
        buckets
          .map((b, i) => {
            const x = padL + i * barStep + barStep / 2;
            const y = padT + plotH - (b.spendUsd / maxSpend) * plotH;
            return `L ${x.toFixed(1)},${y.toFixed(1)}`;
          })
          .join(' ') +
        ` L ${(padL + (buckets.length - 1) * barStep + barStep / 2).toFixed(1)},${(padT + plotH).toFixed(1)} Z`
      : '';

  const maxModelSpend = Math.max(0.0001, ...stats.byModel.map((m) => m.spendUsd));

  const hovered = hoverIdx !== null ? buckets[hoverIdx] : null;

  return (
    <>
      <div className="charts-grid">
        <div className="panel">
          <div className="panel-header">
            <div>
              <div className="panel-title">Spend &amp; Request Activity</div>
              <div className="panel-subtitle">
                {hovered
                  ? `${hovered.label} — ${formatUsd(hovered.spendUsd)} · ${hovered.requests} reqs (${hovered.blockedRequests} blocked)`
                  : 'Hover buckets to inspect cost spikes and blocked loops'}
              </div>
            </div>
            <div style={{ display: 'flex', gap: 12, fontSize: 11.5, color: 'var(--text-muted)' }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                <span className="legend-swatch" style={{ background: 'var(--accent)' }} />
                Spend USD
              </span>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                <span className="legend-swatch" style={{ background: 'rgba(161, 161, 170, 0.35)' }} />
                Requests
              </span>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                <span className="legend-swatch" style={{ background: 'var(--rose)' }} />
                Blocked
              </span>
            </div>
          </div>
          <div className="panel-body">
            {buckets.length === 0 ? (
              <div style={{ height: 190, display: 'grid', placeItems: 'center', color: 'var(--text-muted)', fontSize: 13 }}>
                Waiting for traffic…
              </div>
            ) : (
              <svg
                viewBox={`0 0 ${chartW} ${chartH}`}
                className="chart-svg"
                role="img"
                aria-label="Spend and requests over time chart"
                onMouseLeave={() => setHoverIdx(null)}
              >
                <defs>
                  <linearGradient id="twAreaGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#22d3ee" stopOpacity="0.28" />
                    <stop offset="100%" stopColor="#22d3ee" stopOpacity="0.01" />
                  </linearGradient>
                </defs>

                {/* Gridlines */}
                {[0, 0.5, 1].map((ratio) => {
                  const y = padT + plotH - ratio * plotH;
                  return (
                    <g key={ratio}>
                      <line
                        x1={padL}
                        x2={chartW - padR}
                        y1={y}
                        y2={y}
                        stroke="var(--border)"
                        strokeDasharray={ratio === 0 ? undefined : '3 3'}
                      />
                      <text
                        x={padL - 8}
                        y={y + 4}
                        textAnchor="end"
                        fill="var(--text-muted)"
                        fontSize="10"
                        className="mono"
                      >
                        {formatUsd(maxSpend * ratio)}
                      </text>
                    </g>
                  );
                })}

                {/* Request bars */}
                {buckets.map((b, i) => {
                  const cx = padL + i * barStep + barStep / 2;
                  const h = (b.requests / maxReqs) * (plotH * 0.65);
                  const blockedH = b.blockedRequests > 0 ? Math.max(4, (b.blockedRequests / maxReqs) * (plotH * 0.65)) : 0;
                  return (
                    <g key={b.timestamp}>
                      <rect
                        x={cx - barW / 2}
                        y={padT + plotH - h}
                        width={barW}
                        height={h}
                        rx={3}
                        fill={hoverIdx === i ? 'rgba(161, 161, 170, 0.42)' : 'rgba(161, 161, 170, 0.2)'}
                      />
                      {blockedH > 0 && (
                        <rect
                          x={cx - barW / 2}
                          y={padT + plotH - blockedH}
                          width={barW}
                          height={blockedH}
                          rx={3}
                          fill="var(--rose)"
                          opacity="0.85"
                        />
                      )}
                    </g>
                  );
                })}

                {/* Spend area + line */}
                {areaPath && <path d={areaPath} fill="url(#twAreaGrad)" />}
                {linePoints && (
                  <polyline
                    points={linePoints}
                    fill="none"
                    stroke="var(--accent)"
                    strokeWidth="2.2"
                    strokeLinejoin="round"
                    strokeLinecap="round"
                  />
                )}

                {/* Points & hover zones */}
                {buckets.map((b, i) => {
                  const cx = padL + i * barStep + barStep / 2;
                  const cy = padT + plotH - (b.spendUsd / maxSpend) * plotH;
                  const showLabel = i === 0 || i === buckets.length - 1 || i % 4 === 0;
                  return (
                    <g key={`pt-${b.timestamp}`}>
                      {(b.spendUsd > 0 || hoverIdx === i) && (
                        <circle
                          cx={cx}
                          cy={cy}
                          r={hoverIdx === i ? 4.5 : 2.6}
                          fill="var(--accent)"
                          stroke="var(--surface)"
                          strokeWidth="1.5"
                        />
                      )}
                      {showLabel && (
                        <text
                          x={cx}
                          y={chartH - 8}
                          textAnchor="middle"
                          fill="var(--text-muted)"
                          fontSize="10"
                          className="mono"
                        >
                          {b.label}
                        </text>
                      )}
                      <rect
                        x={padL + i * barStep}
                        y={padT}
                        width={barStep}
                        height={plotH}
                        fill="transparent"
                        onMouseEnter={() => setHoverIdx(i)}
                      />
                    </g>
                  );
                })}
              </svg>
            )}
          </div>
        </div>

        <div className="panel">
          <div className="panel-header">
            <div>
              <div className="panel-title">Cost by Model</div>
              <div className="panel-subtitle">{stats.byModel.length} active model(s)</div>
            </div>
          </div>
          <div className="panel-body">
            {stats.byModel.length === 0 ? (
              <div style={{ color: 'var(--text-muted)', fontSize: 13 }}>No model spend recorded yet.</div>
            ) : (
              <div className="model-bar-list">
                {stats.byModel.slice(0, 6).map((m) => {
                  const pct = Math.max(2, (m.spendUsd / maxModelSpend) * 100);
                  return (
                    <div className="model-bar-item" key={`${m.provider}-${m.model}`}>
                      <div className="model-bar-head">
                        <span className="model-bar-name">
                          <span
                            className="provider-dot"
                            style={{ background: providerColor(m.provider) }}
                          />
                          <span className="mono">{m.model}</span>
                        </span>
                        <span className="mono" style={{ fontWeight: 600 }}>
                          {formatUsd(m.spendUsd)}
                        </span>
                      </div>
                      <div className="model-bar-track">
                        <div
                          className="model-bar-fill"
                          style={{ width: `${pct}%`, background: providerColor(m.provider) }}
                        />
                      </div>
                      <div className="model-bar-meta mono">
                        <span>
                          {providerLabel(m.provider)} · {m.requests} reqs
                          {m.blockedRequests > 0 ? ` (${m.blockedRequests} blocked)` : ''}
                        </span>
                        <span>
                          {formatTokens(m.inputTokens + m.outputTokens)} tok
                          {m.savedUsd > 0 ? ` · saved ${formatUsd(m.savedUsd)}` : ''}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>

      {stats.bySession.length > 0 && (
        <div className="panel">
          <div className="panel-header">
            <div>
              <div className="panel-title">Active Agent Sessions</div>
              <div className="panel-subtitle">
                Click any session to filter live traces. Tag requests with{' '}
                <code className="mono">X-TokenWatch-Session</code>.
              </div>
            </div>
          </div>
          <div className="panel-body">
            <div className="sessions-grid">
              {stats.bySession.slice(0, 8).map((s) => (
                <button
                  type="button"
                  key={s.sessionId}
                  className="session-card"
                  style={{ textAlign: 'left', color: 'inherit' }}
                  onClick={() => onSelectSession(s.sessionId)}
                >
                  <div className="session-card-head">
                    <span className="session-id mono">{s.sessionId}</span>
                    <span className="mono" style={{ fontWeight: 700, fontSize: 13 }}>
                      {formatUsd(s.spendUsd)}
                    </span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11.5, color: 'var(--text-muted)' }}>
                    <span>{s.project} · {formatTokens(s.totalTokens)} tok</span>
                    <span>{formatRelativeTime(s.lastActiveAt)}</span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    <span className="badge badge-neutral mono">{s.topModel}</span>
                    <span className="badge badge-neutral mono">{s.requests} reqs</span>
                    {s.blockedRequests > 0 && (
                      <span className="badge badge-blocked mono">{s.blockedRequests} blocked</span>
                    )}
                    {s.alertCount > 0 && s.blockedRequests === 0 && (
                      <span className="badge badge-warning mono">{s.alertCount} alerts</span>
                    )}
                  </div>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
