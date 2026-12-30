import { Check, RotateCcw, Save, ShieldAlert, ShieldCheck } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { BreakerState, GuardrailConfig } from '../types';
import { formatUsd } from '../utils/format';

interface GuardrailsPanelProps {
  config: GuardrailConfig;
  breaker: BreakerState;
  onSave: (next: GuardrailConfig) => Promise<void>;
  onResetBreaker: () => Promise<void>;
}

export function GuardrailsPanel({
  config,
  breaker,
  onSave,
  onResetBreaker,
}: GuardrailsPanelProps) {
  const [draft, setDraft] = useState<GuardrailConfig>(config);
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);

  useEffect(() => {
    setDraft(config);
  }, [config]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await onSave(draft);
      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 2000);
    } finally {
      setSaving(false);
    }
  };

  const parseNullable = (val: string): number | null => {
    const trimmed = val.trim();
    if (!trimmed) return null;
    const n = Number(trimmed);
    return Number.isFinite(n) && n > 0 ? n : null;
  };

  return (
    <div className="guardrails-layout">
      <form className="panel" onSubmit={handleSubmit}>
        <div className="panel-header">
          <div>
            <div className="panel-title">Cost Firewall &amp; Loop Guardrails</div>
            <div className="panel-subtitle">
              Changes apply instantly to live proxy traffic and persist to <code>~/.tokenwatch/config.json</code>.
            </div>
          </div>
          <button type="submit" className="btn btn-primary" disabled={saving}>
            {savedNotice ? <Check size={13} /> : <Save size={13} />}
            {savedNotice ? 'Saved' : saving ? 'Saving…' : 'Save Guardrails'}
          </button>
        </div>

        <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
          <div className="field">
            <label className="field-label">Enforcement Mode</label>
            <div className="mode-switch">
              <button
                type="button"
                className={`mode-option ${draft.mode === 'block' ? 'selected-block' : ''}`}
                onClick={() => setDraft({ ...draft, mode: 'block' })}
              >
                <div style={{ fontWeight: 600, fontSize: 13 }}>Hard Block (HTTP 429)</div>
                <div className="field-help" style={{ marginTop: 2 }}>
                  Stops runaway requests before calling the upstream LLM API.
                </div>
              </button>
              <button
                type="button"
                className={`mode-option ${draft.mode === 'warn' ? 'selected-warn' : ''}`}
                onClick={() => setDraft({ ...draft, mode: 'warn' })}
              >
                <div style={{ fontWeight: 600, fontSize: 13 }}>Warn Only</div>
                <div className="field-help" style={{ marginTop: 2 }}>
                  Allows traffic through while flagging alerts &amp; response headers.
                </div>
              </button>
            </div>
          </div>

          <div className="form-grid">
            <div className="field">
              <label className="field-label" htmlFor="tw-daily">Daily Budget Cap (USD)</label>
              <input
                id="tw-daily"
                type="number"
                min="0"
                step="0.5"
                className="input mono"
                placeholder="Disabled"
                value={draft.dailyBudgetUsd ?? ''}
                onChange={(e) => setDraft({ ...draft, dailyBudgetUsd: parseNullable(e.target.value) })}
              />
              <span className="field-help">Total spend allowed across all sessions today.</span>
            </div>

            <div className="field">
              <label className="field-label" htmlFor="tw-hourly">Hourly Budget Cap (USD)</label>
              <input
                id="tw-hourly"
                type="number"
                min="0"
                step="0.5"
                className="input mono"
                placeholder="Disabled"
                value={draft.hourlyBudgetUsd ?? ''}
                onChange={(e) => setDraft({ ...draft, hourlyBudgetUsd: parseNullable(e.target.value) })}
              />
              <span className="field-help">Rolling 60-minute spend limit to catch bursts.</span>
            </div>

            <div className="field">
              <label className="field-label" htmlFor="tw-session">Per-Session Budget Cap (USD)</label>
              <input
                id="tw-session"
                type="number"
                min="0"
                step="0.25"
                className="input mono"
                placeholder="Disabled"
                value={draft.sessionBudgetUsd ?? ''}
                onChange={(e) => setDraft({ ...draft, sessionBudgetUsd: parseNullable(e.target.value) })}
              />
              <span className="field-help">Max spend per unique X-TokenWatch-Session.</span>
            </div>

            <div className="field">
              <label className="field-label" htmlFor="tw-bloat">Context Bloat Alert (tokens)</label>
              <input
                id="tw-bloat"
                type="number"
                min="1000"
                step="1000"
                className="input mono"
                value={draft.contextBloatTokens}
                onChange={(e) =>
                  setDraft({ ...draft, contextBloatTokens: Math.max(1000, Number(e.target.value) || 60000) })
                }
              />
              <span className="field-help">Flags prompts exceeding this input token count.</span>
            </div>

            <div className="field">
              <label className="field-label" htmlFor="tw-maxreq">Max Single Request Tokens</label>
              <input
                id="tw-maxreq"
                type="number"
                min="0"
                step="5000"
                className="input mono"
                placeholder="Optional (no hard cap)"
                value={draft.maxSingleRequestTokens ?? ''}
                onChange={(e) =>
                  setDraft({ ...draft, maxSingleRequestTokens: parseNullable(e.target.value) })
                }
              />
              <span className="field-help">Hard-rejects single prompts above this estimate.</span>
            </div>
          </div>

          <div style={{ borderTop: '1px solid var(--border)', paddingTop: 18 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 }}>
              <div>
                <div className="field-label">Runaway Loop Detector</div>
                <div className="field-help">
                  Detects identical/near-identical prompt fingerprints (UUIDs and timestamps normalized).
                </div>
              </div>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontSize: 13 }}>
                <input
                  type="checkbox"
                  checked={draft.loopDetectionEnabled}
                  onChange={(e) => setDraft({ ...draft, loopDetectionEnabled: e.target.checked })}
                />
                Enabled
              </label>
            </div>

            <div className="form-grid">
              <div className="field">
                <label className="field-label" htmlFor="tw-loop-thresh">Repeat Threshold</label>
                <input
                  id="tw-loop-thresh"
                  type="number"
                  min="2"
                  max="50"
                  className="input mono"
                  value={draft.loopThreshold}
                  disabled={!draft.loopDetectionEnabled}
                  onChange={(e) =>
                    setDraft({ ...draft, loopThreshold: Math.max(2, Number(e.target.value) || 4) })
                  }
                />
                <span className="field-help">Trip breaker on the Nth repeated request.</span>
              </div>

              <div className="field">
                <label className="field-label" htmlFor="tw-loop-win">Sliding Window (seconds)</label>
                <input
                  id="tw-loop-win"
                  type="number"
                  min="10"
                  max="3600"
                  className="input mono"
                  value={draft.loopWindowSeconds}
                  disabled={!draft.loopDetectionEnabled}
                  onChange={(e) =>
                    setDraft({ ...draft, loopWindowSeconds: Math.max(10, Number(e.target.value) || 120) })
                  }
                />
                <span className="field-help">Lookback window for counting duplicate calls.</span>
              </div>
            </div>
          </div>
        </div>
      </form>

      <div className="panel">
        <div className="panel-header">
          <div className="panel-title">Circuit Breaker Status</div>
        </div>
        <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            {breaker.tripped ? (
              <ShieldAlert size={28} color="var(--rose)" />
            ) : (
              <ShieldCheck size={28} color="var(--emerald)" />
            )}
            <div>
              <div style={{ fontWeight: 700, fontSize: 16, color: breaker.tripped ? 'var(--rose)' : 'var(--emerald)' }}>
                {breaker.tripped ? 'TRIPPED — Blocking Traffic' : 'HEALTHY — Monitoring Traffic'}
              </div>
              <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                {breaker.tripped
                  ? `Triggered by ${breaker.triggerRule ?? 'rule'} at ${breaker.trippedAt ? new Date(breaker.trippedAt).toLocaleTimeString() : 'now'}`
                  : 'All budget and loop guardrails are armed.'}
              </div>
            </div>
          </div>

          {breaker.reason && (
            <div
              style={{
                padding: '10px 12px',
                borderRadius: 7,
                background: 'var(--rose-soft)',
                border: '1px solid color-mix(in srgb, var(--rose) 35%, transparent)',
                fontSize: 12.5,
              }}
            >
              {breaker.reason}
            </div>
          )}

          <div className="meta-grid" style={{ gridTemplateColumns: '1fr 1fr' }}>
            <div className="drawer-section" style={{ padding: 12 }}>
              <div className="meta-item-label">Requests Blocked</div>
              <div className="meta-item-value mono" style={{ fontSize: 20 }}>
                {breaker.blockedCount}
              </div>
            </div>
            <div className="drawer-section" style={{ padding: 12 }}>
              <div className="meta-item-label">Estimated Saved</div>
              <div className="meta-item-value mono" style={{ fontSize: 20, color: 'var(--emerald)' }}>
                {formatUsd(breaker.savedUsd)}
              </div>
            </div>
          </div>

          <button
            className="btn btn-danger"
            onClick={() => void onResetBreaker()}
            disabled={!breaker.tripped}
            style={{ justifyContent: 'center' }}
          >
            <RotateCcw size={14} />
            Reset Circuit Breaker
          </button>
        </div>
      </div>
    </div>
  );
}
