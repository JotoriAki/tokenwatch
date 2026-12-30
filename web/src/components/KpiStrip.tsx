import { Activity, Coins, Cpu, ShieldCheck, ShieldOff, Timer } from 'lucide-react';
import type { BreakerState, GuardrailConfig, StatsSummary } from '../types';
import { formatLatency, formatTokens, formatUsd } from '../utils/format';

interface KpiStripProps {
  stats: StatsSummary;
  breaker: BreakerState;
  guardrails: GuardrailConfig;
}

export function KpiStrip({ stats, breaker, guardrails }: KpiStripProps) {
  const dailyCapLabel = guardrails.dailyBudgetUsd
    ? `/ $${guardrails.dailyBudgetUsd} daily`
    : 'no daily cap';

  return (
    <section className="kpi-grid" aria-label="Key metrics">
      <div className="kpi-card">
        <div className="kpi-label">
          <span>Total Spend</span>
          <Coins size={15} />
        </div>
        <div className="kpi-value mono">{formatUsd(stats.totalSpendUsd)}</div>
        <div className="kpi-sub mono">
          <span>Today {formatUsd(stats.todaySpendUsd)}</span>
          <span>·</span>
          <span>{dailyCapLabel}</span>
        </div>
      </div>

      <div className="kpi-card">
        <div className="kpi-label">
          <span>Total Saved</span>
          <Activity size={15} />
        </div>
        <div className="kpi-value emerald mono">{formatUsd(stats.totalSavedUsd)}</div>
        <div className="kpi-sub mono">
          <span>Cache {formatUsd(stats.cacheSavingsUsd)}</span>
          <span>·</span>
          <span>Blocked {formatUsd(stats.blockedSavingsUsd)}</span>
        </div>
      </div>

      <div className="kpi-card">
        <div className="kpi-label">
          <span>Token Volume</span>
          <Cpu size={15} />
        </div>
        <div className="kpi-value mono">
          {formatTokens(stats.totalInputTokens + stats.totalOutputTokens)}
        </div>
        <div className="kpi-sub mono">
          <span>{formatTokens(stats.totalInputTokens)}/{formatTokens(stats.totalOutputTokens)}</span>
          <span>·</span>
          <span>{stats.cacheHitRate}% cache</span>
        </div>
      </div>

      <div className="kpi-card">
        <div className="kpi-label">
          <span>Avg Latency</span>
          <Timer size={15} />
        </div>
        <div className="kpi-value mono">{formatLatency(stats.avgLatencyMs)}</div>
        <div className="kpi-sub mono">
          <span>TTFT {formatLatency(stats.avgTtftMs)}</span>
          <span>·</span>
          <span>{stats.totalRequests} reqs</span>
        </div>
      </div>

      <div className="kpi-card">
        <div className="kpi-label">
          <span>Cost Firewall</span>
          {breaker.tripped ? <ShieldOff size={15} color="var(--rose)" /> : <ShieldCheck size={15} color="var(--emerald)" />}
        </div>
        <div className={`kpi-value ${breaker.tripped ? 'rose' : 'emerald'}`}>
          {breaker.tripped ? 'Tripped' : 'Active'}
        </div>
        <div className="kpi-sub mono">
          <span>{guardrails.mode === 'block' ? 'Hard block 429' : 'Warn only'}</span>
          <span>·</span>
          <span>{stats.blockedRequests} blocked</span>
        </div>
      </div>
    </section>
  );
}
