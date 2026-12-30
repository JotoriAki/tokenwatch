import { Check, Copy, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { TraceRecord } from '../types';
import {
  buildCurlSnippet,
  formatLatency,
  formatTokens,
  formatUsd,
  providerLabel,
  shortAlertLabel,
} from '../utils/format';

interface TraceDrawerProps {
  trace: TraceRecord | null;
  bindUrl: string;
  onClose: () => void;
}

export function TraceDrawer({ trace, bindUrl, onClose }: TraceDrawerProps) {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    if (trace) window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [trace, onClose]);

  if (!trace) return null;

  const pb = trace.promptBreakdown;
  const totalPb = Math.max(1, pb.totalEstimatedTokens);
  const segs = [
    { key: 'system', label: 'System prompt', tokens: pb.systemTokens, color: '#22d3ee' },
    { key: 'tools', label: `Tool schemas (${pb.toolCount})`, tokens: pb.toolsTokens, color: '#f59e0b' },
    { key: 'history', label: 'Conversation history', tokens: pb.historyTokens, color: '#a78bfa' },
    { key: 'user', label: 'Latest prompt', tokens: pb.latestUserTokens, color: '#10b981' },
  ];

  const handleCopyCurl = async () => {
    try {
      await navigator.clipboard.writeText(buildCurlSnippet(trace, bindUrl));
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard failure
    }
  };

  return (
    <div className="drawer-backdrop" onClick={onClose} role="dialog" aria-modal="true" aria-label="Trace details">
      <div className="drawer-panel" onClick={(e) => e.stopPropagation()}>
        <div className="drawer-header">
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span className="mono" style={{ fontWeight: 700, fontSize: 15 }}>
                {trace.model}
              </span>
              {trace.status === 'ok' && <span className="badge badge-ok mono">HTTP {trace.httpStatus}</span>}
              {trace.status === 'blocked' && <span className="badge badge-blocked mono">BLOCKED 429</span>}
              {trace.status === 'error' && <span className="badge badge-error mono">ERROR {trace.httpStatus}</span>}
            </div>
            <div className="mono" style={{ fontSize: 11.5, color: 'var(--text-muted)', marginTop: 4 }}>
              {trace.id} · {providerLabel(trace.provider)} · {trace.endpoint}
            </div>
          </div>
          <div style={{ display: 'flex', gap: 6 }}>
            <button className="btn" onClick={handleCopyCurl}>
              {copied ? <Check size={13} color="var(--emerald)" /> : <Copy size={13} />}
              {copied ? 'Copied' : 'Copy cURL'}
            </button>
            <button className="btn btn-icon" onClick={onClose} aria-label="Close drawer">
              <X size={16} />
            </button>
          </div>
        </div>

        <div className="drawer-body">
          {/* Metadata */}
          <div className="drawer-section">
            <div className="meta-grid">
              <div>
                <div className="meta-item-label">Session</div>
                <div className="meta-item-value mono">{trace.sessionId}</div>
              </div>
              <div>
                <div className="meta-item-label">Project</div>
                <div className="meta-item-value mono">{trace.project}</div>
              </div>
              <div>
                <div className="meta-item-label">Latency / TTFT</div>
                <div className="meta-item-value mono">
                  {formatLatency(trace.latencyMs)} / {formatLatency(trace.ttftMs)}
                </div>
              </div>
              <div>
                <div className="meta-item-label">Timestamp</div>
                <div className="meta-item-value mono" style={{ fontSize: 11.5 }}>
                  {new Date(trace.timestamp).toLocaleString()}
                </div>
              </div>
              <div>
                <div className="meta-item-label">Fingerprint</div>
                <div className="meta-item-value mono">{trace.fingerprint}</div>
              </div>
              <div>
                <div className="meta-item-label">Transport</div>
                <div className="meta-item-value">{trace.streaming ? 'SSE Stream' : 'JSON'}</div>
              </div>
            </div>
          </div>

          {/* Alerts / Block reason */}
          {(trace.alerts.length > 0 || trace.blockReason || trace.errorMessage) && (
            <div className="drawer-section" style={{ borderColor: trace.status === 'blocked' ? 'var(--rose)' : 'var(--amber)' }}>
              <div className="drawer-section-title">
                <span>Guardrail Signals</span>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {trace.alerts.map((a, i) => (
                  <div key={i} style={{ display: 'flex', alignItems: 'flex-start', gap: 8, fontSize: 12.5 }}>
                    <span className={`badge ${a.severity === 'critical' ? 'badge-critical' : 'badge-warning'} mono`}>
                      {shortAlertLabel(a.code)}
                    </span>
                    <span>{a.message}</span>
                  </div>
                ))}
                {trace.errorMessage && (
                  <div style={{ fontSize: 12.5, color: 'var(--rose)' }}>{trace.errorMessage}</div>
                )}
              </div>
            </div>
          )}

          {/* Prompt Context Breakdown */}
          <div className="drawer-section">
            <div className="drawer-section-title">
              <span>Prompt Context Breakdown</span>
              <span className="mono">{formatTokens(pb.totalEstimatedTokens)} est. input tokens</span>
            </div>
            <div className="stacked-bar">
              {segs.map((s) =>
                s.tokens > 0 ? (
                  <div
                    key={s.key}
                    style={{
                      width: `${(s.tokens / totalPb) * 100}%`,
                      background: s.color,
                    }}
                    title={`${s.label}: ${formatTokens(s.tokens)} tokens`}
                  />
                ) : null,
              )}
            </div>
            <div className="stacked-legend">
              {segs.map((s) => (
                <div className="legend-item" key={s.key}>
                  <span className="legend-left">
                    <span className="legend-swatch" style={{ background: s.color }} />
                    <span>{s.label}</span>
                  </span>
                  <span className="mono" style={{ fontWeight: 600 }}>
                    {formatTokens(s.tokens)}{' '}
                    <span style={{ color: 'var(--text-muted)', fontWeight: 400 }}>
                      ({Math.round((s.tokens / totalPb) * 100)}%)
                    </span>
                  </span>
                </div>
              ))}
            </div>
          </div>

          {/* Cost Breakdown */}
          <div className="drawer-section">
            <div className="drawer-section-title">
              <span>Cost Formula</span>
              <span className="mono">matched: {trace.cost.modelMatched}</span>
            </div>
            <div className="meta-grid">
              <div>
                <div className="meta-item-label">Uncached Input</div>
                <div className="meta-item-value mono">{formatUsd(trace.cost.inputUsd)}</div>
              </div>
              <div>
                <div className="meta-item-label">Cached Input</div>
                <div className="meta-item-value mono">{formatUsd(trace.cost.cachedInputUsd)}</div>
              </div>
              <div>
                <div className="meta-item-label">Output</div>
                <div className="meta-item-value mono">{formatUsd(trace.cost.outputUsd)}</div>
              </div>
              <div>
                <div className="meta-item-label">
                  {trace.status === 'blocked' ? 'Estimated Saved' : 'Total Cost'}
                </div>
                <div
                  className="meta-item-value mono"
                  style={{ color: trace.status === 'blocked' ? 'var(--emerald)' : 'var(--text)', fontSize: 16 }}
                >
                  {trace.status === 'blocked'
                    ? formatUsd(trace.savedUsd ?? 0)
                    : formatUsd(trace.cost.totalUsd)}
                </div>
              </div>
              <div>
                <div className="meta-item-label">Cache Savings</div>
                <div className="meta-item-value mono" style={{ color: 'var(--emerald)' }}>
                  {formatUsd(trace.cost.cacheSavingsUsd)}
                </div>
              </div>
              <div>
                <div className="meta-item-label">Token Count</div>
                <div className="meta-item-value mono">
                  {formatTokens(trace.usage.inputTokens)} / {formatTokens(trace.usage.outputTokens)}
                  {trace.usage.estimated ? ' (est)' : ''}
                </div>
              </div>
            </div>
          </div>

          {/* Tool calls */}
          {trace.toolCalls.length > 0 && (
            <div className="drawer-section">
              <div className="drawer-section-title">
                <span>Tool Calls Invoked</span>
                <span className="mono">{trace.toolCalls.length}</span>
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {trace.toolCalls.map((tool, i) => (
                  <span key={`${tool}-${i}`} className="badge badge-cache mono">
                    {tool}
                  </span>
                ))}
              </div>
            </div>
          )}

          {/* Request & Response Previews */}
          <div className="drawer-section">
            <div className="drawer-section-title">
              <span>Request Preview (API keys redacted)</span>
            </div>
            <pre className="code-block">
              {JSON.stringify(trace.requestPreview ?? {}, null, 2)}
            </pre>
          </div>

          {trace.responsePreview && (
            <div className="drawer-section">
              <div className="drawer-section-title">
                <span>Response Preview</span>
              </div>
              <pre className="code-block">{trace.responsePreview}</pre>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
