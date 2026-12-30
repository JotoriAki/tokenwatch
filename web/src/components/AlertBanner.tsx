import { AlertTriangle, RotateCcw, ShieldAlert } from 'lucide-react';
import type { BreakerState, StatsSummary } from '../types';
import { formatUsd } from '../utils/format';

interface AlertBannerProps {
  breaker: BreakerState;
  stats: StatsSummary;
  onResetBreaker: () => void;
  onViewAlerts: () => void;
}

export function AlertBanner({
  breaker,
  stats,
  onResetBreaker,
  onViewAlerts,
}: AlertBannerProps) {
  if (breaker.tripped) {
    return (
      <div className="alert-banner critical" role="alert">
        <div className="alert-banner-left">
          <ShieldAlert className="alert-banner-icon" size={20} />
          <div>
            <div className="alert-banner-title">
              Circuit Breaker Tripped
              {breaker.triggerRule && (
                <span className="badge badge-critical mono">{breaker.triggerRule}</span>
              )}
            </div>
            <div className="alert-banner-desc">
              {breaker.reason} Blocked{' '}
              <strong className="mono">{breaker.blockedCount}</strong> request(s) and saved an estimated{' '}
              <strong className="mono">{formatUsd(breaker.savedUsd)}</strong>.
            </div>
          </div>
        </div>
        <div style={{ display: 'flex', gap: 8, flexShrink: 0 }}>
          <button className="btn" onClick={onViewAlerts}>
            Inspect Blocked
          </button>
          <button className="btn btn-danger" onClick={onResetBreaker}>
            <RotateCcw size={13} />
            Reset Breaker
          </button>
        </div>
      </div>
    );
  }

  if (stats.bloatAlertCount > 0) {
    return (
      <div className="alert-banner warning" role="status">
        <div className="alert-banner-left">
          <AlertTriangle className="alert-banner-icon" size={19} />
          <div>
            <div className="alert-banner-title">
              Context Bloat Detected
              <span className="badge badge-warning mono">{stats.bloatAlertCount} alerts</span>
            </div>
            <div className="alert-banner-desc">
              Large tool schemas or rapid context growth were flagged in recent agent turns. Review prompt breakdowns to trim unnecessary tokens.
            </div>
          </div>
        </div>
        <button className="btn" onClick={onViewAlerts}>
          View Alerts
        </button>
      </div>
    );
  }

  return null;
}
