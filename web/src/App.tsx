import {
  LayoutDashboard,
  ListTree,
  Moon,
  Play,
  Shield,
  Square,
  Sun,
  Terminal,
  Trash2,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertBanner } from './components/AlertBanner';
import { GuardrailsPanel } from './components/GuardrailsPanel';
import { KpiStrip } from './components/KpiStrip';
import { SetupGuide } from './components/SetupGuide';
import { SpendCharts } from './components/SpendCharts';
import { TraceDrawer } from './components/TraceDrawer';
import { TraceTable } from './components/TraceTable';
import type {
  BreakerState,
  GuardrailConfig,
  Provider,
  StatsSummary,
  TraceRecord,
  TraceStatus,
} from './types';

type TabKey = 'overview' | 'traces' | 'guardrails' | 'setup';

const EMPTY_STATS: StatsSummary = {
  totalSpendUsd: 0,
  todaySpendUsd: 0,
  hourSpendUsd: 0,
  totalSavedUsd: 0,
  cacheSavingsUsd: 0,
  blockedSavingsUsd: 0,
  totalRequests: 0,
  blockedRequests: 0,
  errorRequests: 0,
  totalInputTokens: 0,
  totalOutputTokens: 0,
  totalCachedTokens: 0,
  cacheHitRate: 0,
  avgLatencyMs: 0,
  avgTtftMs: null,
  bloatAlertCount: 0,
  loopAlertCount: 0,
  byModel: [],
  byProvider: [],
  bySession: [],
  timeseries: [],
};

const EMPTY_BREAKER: BreakerState = {
  tripped: false,
  reason: null,
  trippedAt: null,
  triggerRule: null,
  blockedCount: 0,
  savedUsd: 0,
};

const EMPTY_GUARDRAILS: GuardrailConfig = {
  mode: 'block',
  dailyBudgetUsd: 25,
  hourlyBudgetUsd: 10,
  sessionBudgetUsd: 5,
  loopDetectionEnabled: true,
  loopThreshold: 4,
  loopWindowSeconds: 120,
  contextBloatTokens: 60000,
  maxSingleRequestTokens: null,
};

export default function App() {
  const [tab, setTab] = useState<TabKey>('overview');
  const [theme, setTheme] = useState<'dark' | 'light'>('dark');
  const [connected, setConnected] = useState(false);
  const [demoRunning, setDemoRunning] = useState(false);
  const [bindUrl, setBindUrl] = useState(() => window.location.origin);

  const [stats, setStats] = useState<StatsSummary>(EMPTY_STATS);
  const [breaker, setBreaker] = useState<BreakerState>(EMPTY_BREAKER);
  const [guardrails, setGuardrails] = useState<GuardrailConfig>(EMPTY_GUARDRAILS);
  const [traces, setTraces] = useState<TraceRecord[]>([]);
  const [selectedTrace, setSelectedTrace] = useState<TraceRecord | null>(null);

  // Filters
  const [search, setSearch] = useState('');
  const [providerFilter, setProviderFilter] = useState<Provider | 'all'>('all');
  const [statusFilter, setStatusFilter] = useState<TraceStatus | 'all'>('all');
  const [alertsOnly, setAlertsOnly] = useState(false);
  const [sessionFilter, setSessionFilter] = useState('');

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
  }, [theme]);

  const fetchInitialData = useCallback(async () => {
    try {
      const [statsRes, tracesRes] = await Promise.all([
        fetch('/_tokenwatch/api/stats'),
        fetch('/_tokenwatch/api/traces?limit=250'),
      ]);
      if (statsRes.ok) {
        const data = await statsRes.json();
        if (data.stats) setStats(data.stats);
        if (data.breaker) setBreaker(data.breaker);
        if (data.guardrails) setGuardrails(data.guardrails);
        if (typeof data.demoRunning === 'boolean') setDemoRunning(data.demoRunning);
        if (data.bindUrl) setBindUrl(data.bindUrl);
      }
      if (tracesRes.ok) {
        const data = await tracesRes.json();
        if (Array.isArray(data.items)) setTraces(data.items);
      }
    } catch {
      // SSE will recover once server is reachable
    }
  }, []);

  useEffect(() => {
    void fetchInitialData();

    const es = new EventSource('/_tokenwatch/api/events');
    es.onopen = () => setConnected(true);
    es.onerror = () => setConnected(false);

    es.addEventListener('snapshot', (e) => {
      try {
        const data = JSON.parse((e as MessageEvent).data);
        if (data.stats) setStats(data.stats);
        if (data.breaker) setBreaker(data.breaker);
        if (data.guardrails) setGuardrails(data.guardrails);
        if (typeof data.demoRunning === 'boolean') setDemoRunning(data.demoRunning);
        if (data.bindUrl) setBindUrl(data.bindUrl);
        setConnected(true);
      } catch {
        // ignore
      }
    });

    es.addEventListener('trace', (e) => {
      try {
        const record = JSON.parse((e as MessageEvent).data) as TraceRecord;
        setTraces((prev) => {
          if (prev.some((p) => p.id === record.id)) return prev;
          return [record, ...prev].slice(0, 500);
        });
      } catch {
        // ignore
      }
    });

    es.addEventListener('stats', (e) => {
      try {
        setStats(JSON.parse((e as MessageEvent).data) as StatsSummary);
      } catch {
        // ignore
      }
    });

    es.addEventListener('breaker', (e) => {
      try {
        setBreaker(JSON.parse((e as MessageEvent).data) as BreakerState);
      } catch {
        // ignore
      }
    });

    es.addEventListener('config', (e) => {
      try {
        setGuardrails(JSON.parse((e as MessageEvent).data) as GuardrailConfig);
      } catch {
        // ignore
      }
    });

    es.addEventListener('demo', (e) => {
      try {
        const info = JSON.parse((e as MessageEvent).data);
        if (typeof info.running === 'boolean') setDemoRunning(info.running);
      } catch {
        // ignore
      }
    });

    es.addEventListener('clear', () => {
      setTraces([]);
      setSelectedTrace(null);
    });

    return () => {
      es.close();
    };
  }, [fetchInitialData]);

  const filteredTraces = useMemo(() => {
    const q = search.trim().toLowerCase();
    return traces.filter((t) => {
      if (providerFilter !== 'all' && t.provider !== providerFilter) return false;
      if (statusFilter !== 'all' && t.status !== statusFilter) return false;
      if (sessionFilter && t.sessionId !== sessionFilter) return false;
      if (alertsOnly && t.alerts.length === 0) return false;
      if (q) {
        const hay = [
          t.model,
          t.provider,
          t.sessionId,
          t.project,
          t.endpoint,
          ...t.toolCalls,
          t.blockReason ?? '',
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [traces, search, providerFilter, statusFilter, sessionFilter, alertsOnly]);

  const handleToggleDemo = async () => {
    const endpoint = demoRunning ? '/_tokenwatch/api/demo/stop' : '/_tokenwatch/api/demo/start';
    const res = await fetch(endpoint, { method: 'POST' });
    if (res.ok) {
      const data = await res.json();
      setDemoRunning(Boolean(data.demoRunning));
    }
  };

  const handleClear = async () => {
    await fetch('/_tokenwatch/api/traces', { method: 'DELETE' });
    setTraces([]);
    setSelectedTrace(null);
    void fetchInitialData();
  };

  const handleSaveGuardrails = async (next: GuardrailConfig) => {
    const res = await fetch('/_tokenwatch/api/guardrails', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(next),
    });
    if (res.ok) {
      const data = await res.json();
      if (data.config) setGuardrails(data.config);
      if (data.breaker) setBreaker(data.breaker);
    }
  };

  const handleResetBreaker = async () => {
    const res = await fetch('/_tokenwatch/api/guardrails/reset', { method: 'POST' });
    if (res.ok) {
      const data = await res.json();
      if (data.breaker) setBreaker(data.breaker);
    }
  };

  const switchTab = (next: TabKey) => {
    setTab(next);
    window.scrollTo({ top: 0, behavior: 'instant' });
  };

  const jumpToAlerts = () => {
    setAlertsOnly(true);
    switchTab('traces');
  };

  const jumpToSession = (sid: string) => {
    setSessionFilter(sid);
    switchTab('traces');
  };

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="topbar-inner">
          <div className="brand-group">
            <div className="brand">
              <div className="brand-icon" aria-hidden="true">
                <Shield size={16} />
              </div>
              <span>TokenWatch</span>
            </div>

            <span className={`live-pill ${connected ? 'connected' : ''}`}>
              <span className="live-dot" />
              {connected ? 'Live' : 'Reconnecting'}
            </span>

            <nav className="nav-tabs" aria-label="Dashboard sections">
              <button
                className={`nav-tab ${tab === 'overview' ? 'active' : ''}`}
                onClick={() => switchTab('overview')}
              >
                <LayoutDashboard size={14} />
                Overview
              </button>
              <button
                className={`nav-tab ${tab === 'traces' ? 'active' : ''}`}
                onClick={() => switchTab('traces')}
              >
                <ListTree size={14} />
                Live Traces
                <span className="nav-count mono">{traces.length}</span>
              </button>
              <button
                className={`nav-tab ${tab === 'guardrails' ? 'active' : ''}`}
                onClick={() => switchTab('guardrails')}
              >
                <Shield size={14} />
                Guardrails
              </button>
              <button
                className={`nav-tab ${tab === 'setup' ? 'active' : ''}`}
                onClick={() => switchTab('setup')}
              >
                <Terminal size={14} />
                Quick Setup
              </button>
            </nav>
          </div>

          <div className="topbar-actions">
            <button
              className={`btn ${demoRunning ? 'btn-demo-active' : 'btn-primary'}`}
              onClick={() => void handleToggleDemo()}
            >
              {demoRunning ? <Square size={12} /> : <Play size={12} />}
              {demoRunning ? 'Stop Demo' : 'Run Live Demo'}
            </button>
            <button
              className="btn"
              onClick={() => void handleClear()}
              title="Clear recorded traces"
              disabled={traces.length === 0}
            >
              <Trash2 size={13} />
              Clear
            </button>
            <button
              className="btn btn-icon"
              onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
              title={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
              aria-label="Toggle color theme"
            >
              {theme === 'dark' ? <Sun size={14} /> : <Moon size={14} />}
            </button>
          </div>
        </div>
      </header>

      <main className="main-container">
        <AlertBanner
          breaker={breaker}
          stats={stats}
          onResetBreaker={() => void handleResetBreaker()}
          onViewAlerts={jumpToAlerts}
        />

        {tab === 'overview' && (
          <>
            <KpiStrip stats={stats} breaker={breaker} guardrails={guardrails} />
            <SpendCharts stats={stats} onSelectSession={jumpToSession} />
            <TraceTable
              traces={traces}
              search={search}
              onSearchChange={setSearch}
              providerFilter={providerFilter}
              onProviderChange={setProviderFilter}
              statusFilter={statusFilter}
              onStatusChange={setStatusFilter}
              alertsOnly={alertsOnly}
              onAlertsOnlyChange={setAlertsOnly}
              sessionFilter={sessionFilter}
              onClearSessionFilter={() => setSessionFilter('')}
              onSelectTrace={setSelectedTrace}
              showFilters={false}
              limit={8}
              title="Recent Activity"
              onStartDemo={() => void handleToggleDemo()}
              onViewAll={() => switchTab('traces')}
            />
          </>
        )}

        {tab === 'traces' && (
          <TraceTable
            traces={filteredTraces}
            search={search}
            onSearchChange={setSearch}
            providerFilter={providerFilter}
            onProviderChange={setProviderFilter}
            statusFilter={statusFilter}
            onStatusChange={setStatusFilter}
            alertsOnly={alertsOnly}
            onAlertsOnlyChange={setAlertsOnly}
            sessionFilter={sessionFilter}
            onClearSessionFilter={() => setSessionFilter('')}
            onSelectTrace={setSelectedTrace}
            onStartDemo={() => void handleToggleDemo()}
          />
        )}

        {tab === 'guardrails' && (
          <GuardrailsPanel
            config={guardrails}
            breaker={breaker}
            onSave={handleSaveGuardrails}
            onResetBreaker={handleResetBreaker}
          />
        )}

        {tab === 'setup' && <SetupGuide bindUrl={bindUrl} />}
      </main>

      <footer className="footer">
        TokenWatch v0.1.0 · Local-first LLM cost firewall · Zero cloud telemetry · Proxy listening at{' '}
        <span className="mono">{bindUrl}</span>
      </footer>

      <TraceDrawer
        trace={selectedTrace}
        bindUrl={bindUrl}
        onClose={() => setSelectedTrace(null)}
      />
    </div>
  );
}
