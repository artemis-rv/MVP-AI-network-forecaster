import { Fragment, useState } from 'react';
import { 
  Activity, Server, Database, Cloud, AlertTriangle, 
  CheckCircle, Clock, Cpu, HardDrive
} from 'lucide-react';
import {
  SERVICES as mockServices, EVENTS as mockEvents, RESOURCE_USAGE, JOBS, DEGRADED_BANNER,
} from '@/data/adminSampleData';
import { AnimateIcon } from '@animate-ui/react/icons';
import { Refresh } from '@/components/animate-ui/icons/hugeicons/refresh';
import { HoverInfo, HoverFacts } from '@/components/ui/motion/HoverInfo';

const SAMPLE_HINT = 'Sample value, not a measurement of the running system.';
const RESOURCE_ICONS = [<Cpu key="cpu" size={14} />, <HardDrive key="mem" size={14} />, <Database key="disk" size={14} />];

export function SystemHealthPage() {
  const [lastUpdated, setLastUpdated] = useState(new Date().toLocaleTimeString());
  const [isRefreshing, setIsRefreshing] = useState(false);

  const handleRefresh = () => {
    setIsRefreshing(true);
    setTimeout(() => {
      setLastUpdated(new Date().toLocaleTimeString());
      setIsRefreshing(false);
    }, 800);
  };

  const getStatusColor = (status: string) => {
    if (status === 'Healthy') return 'var(--color-safe)';
    if (status === 'Degraded') return 'var(--color-warning)';
    return 'var(--color-critical)';
  };

  const getStatusIcon = (status: string) => {
    if (status === 'Healthy') return <CheckCircle size={16} color="var(--color-safe)" />;
    if (status === 'Degraded') return <AlertTriangle size={16} color="var(--color-warning)" />;
    return <AlertTriangle size={16} color="var(--color-critical)" />;
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, overflow: 'hidden' }}>
      <div style={{ flex: 1, overflowY: 'auto', padding: '24px 32px', maxWidth: 1400, margin: '0 auto', width: '100%' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 24 }}>
          <div>
            <h1 style={{ fontSize: 24, fontWeight: 800, color: 'var(--text-primary)', display: 'flex', alignItems: 'center', gap: 12 }}>
              <Activity size={24} color="var(--primary)" /> System Health
            </h1>
            <p style={{ fontSize: 13, color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: 8, marginTop: 4 }}>
              <Clock size={12} /> Last updated: {lastUpdated}
            </p>
          </div>
          <AnimateIcon animateOnHover asChild>
            <button 
              onClick={handleRefresh}
              style={{ background: 'var(--bg-card)', border: '1px solid var(--border-default)', padding: '8px 16px', borderRadius: 8, fontSize: 13, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}
            >
              <Refresh size={16} className={isRefreshing ? 'spin' : ''} aria-hidden="true" /> {isRefreshing ? 'Refreshing...' : 'Refresh Status'}
            </button>
          </AnimateIcon>
        </div>

        {/* Global Status Banner */}
        <div style={{ background: 'var(--color-warning-light)', border: '1px solid var(--color-warning)', borderRadius: 12, padding: '16px 20px', display: 'flex', alignItems: 'center', gap: 12, marginBottom: 24 }}>
          <AlertTriangle size={24} color="var(--color-warning)" />
          <div>
            <div style={{ fontSize: 15, fontWeight: 700, color: '#9a3412' }}>{DEGRADED_BANNER.title}</div>
            <div style={{ fontSize: 13, color: '#9a3412', marginTop: 2 }}>{DEGRADED_BANNER.detail}</div>
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 24, marginBottom: 24 }}>
          {/* Resource Usage */}
          <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border-default)', borderRadius: 12, padding: 20 }}>
            <h2 style={{ fontSize: 15, fontWeight: 700, marginBottom: 16, display: 'flex', alignItems: 'center', gap: 8 }}>
              <HardDrive size={16} /> Resource Utilization
            </h2>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              {RESOURCE_USAGE.map((r, i) => ({ ...r, icon: RESOURCE_ICONS[i] })).map((res, i) => (
                <HoverInfo key={i} content={
                  <HoverFacts title={res.label} rows={[['Used', `${res.val}%`], ['Free', `${100 - res.val}%`]]} hint={`Highlighted above 75%. ${SAMPLE_HINT}`} />
                }>
                  <div tabIndex={0}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, fontWeight: 600, marginBottom: 6 }}>
                      <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>{res.icon} {res.label}</span>
                      <span>{res.val}%</span>
                    </div>
                    <div style={{ width: '100%', height: 6, background: 'var(--bg-workspace)', borderRadius: 999, overflow: 'hidden' }}>
                      <div style={{ width: `${res.val}%`, height: '100%', background: res.val > 75 ? 'var(--color-warning)' : 'var(--primary)', borderRadius: 999 }} />
                    </div>
                  </div>
                </HoverInfo>
              ))}
            </div>
          </div>

          {/* Jobs & Telemetry Overview */}
          <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border-default)', borderRadius: 12, padding: 20 }}>
            <h2 style={{ fontSize: 15, fontWeight: 700, marginBottom: 16 }}>Analysis Jobs & Telemetry</h2>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
              <HoverInfo content={<HoverFacts title="Active Jobs" rows={[['Active', JOBS.active], ['Completed today', JOBS.completedToday]]} hint={SAMPLE_HINT} />}>
                <div tabIndex={0} style={{ padding: 12, background: 'var(--bg-workspace)', borderRadius: 8, border: '1px solid var(--border-subtle)' }}>
                  <div style={{ fontSize: 11, color: 'var(--text-muted)', fontWeight: 600, textTransform: 'uppercase' }}>Active Jobs</div>
                  <div style={{ fontSize: 24, fontWeight: 800, color: 'var(--primary)', marginTop: 4 }}>{JOBS.active}</div>
                  <div style={{ fontSize: 11, color: 'var(--text-secondary)', marginTop: 4 }}>{JOBS.completedToday} Completed today</div>
                </div>
              </HoverInfo>
              <HoverInfo content={<HoverFacts title="Telemetry Sources" rows={[['Connected', JOBS.telemetrySources]]} hint={SAMPLE_HINT} />}>
                <div tabIndex={0} style={{ padding: 12, background: 'var(--bg-workspace)', borderRadius: 8, border: '1px solid var(--border-subtle)' }}>
                  <div style={{ fontSize: 11, color: 'var(--text-muted)', fontWeight: 600, textTransform: 'uppercase' }}>Telemetry Sources</div>
                  <div style={{ fontSize: 24, fontWeight: 800, color: 'var(--color-safe)', marginTop: 4 }}>{JOBS.telemetrySources}</div>
                  <div style={{ fontSize: 11, color: 'var(--color-safe)', marginTop: 4, display: 'flex', alignItems: 'center', gap: 4 }}><CheckCircle size={10} /> All Connected</div>
                </div>
              </HoverInfo>
            </div>
          </div>
        </div>

        {/* Services Grid */}
        <h2 style={{ fontSize: 16, fontWeight: 700, marginBottom: 16, marginTop: 32 }}>Microservices Status</h2>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: 16, marginBottom: 32 }}>
          {mockServices.map((svc, i) => {
            // A hover card only where the event log has something to add about this service.
            const event = mockEvents.find((e) => e.message.includes(svc.name));
            const tile = (
              <div tabIndex={event ? 0 : undefined} style={{ background: 'var(--bg-card)', border: '1px solid var(--border-default)', borderRadius: 12, padding: 16, display: 'flex', alignItems: 'center', gap: 12 }}>
                <div style={{ width: 40, height: 40, borderRadius: 8, background: 'var(--bg-workspace)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  {svc.type === 'Server' ? <Server size={18} color="var(--text-secondary)" /> : svc.type === 'Database' ? <Database size={18} color="var(--text-secondary)" /> : <Cloud size={18} color="var(--text-secondary)" />}
                </div>
                <div style={{ flex: 1 }}>
                  <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-primary)' }}>{svc.name}</div>
                  <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 2 }}>{svc.type}</div>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 4 }}>
                  {getStatusIcon(svc.status)}
                  <span style={{ fontSize: 11, fontWeight: 700, color: getStatusColor(svc.status) }}>{svc.status}</span>
                </div>
              </div>
            );
            return event ? (
              <HoverInfo key={i} content={
                <HoverFacts title={svc.name} rows={[['Status', svc.status], ['Last logged event', event.time]]} hint={event.message} />
              }>
                {tile}
              </HoverInfo>
            ) : (
              <Fragment key={i}>{tile}</Fragment>
            );
          })}
        </div>

        {/* Recent Events */}
        <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border-default)', borderRadius: 12, overflow: 'hidden' }}>
          <div style={{ padding: '16px 20px', borderBottom: '1px solid var(--border-subtle)', background: 'var(--bg-workspace)' }}>
            <h2 style={{ fontSize: 14, fontWeight: 700, color: 'var(--text-primary)' }}>System Events Log</h2>
          </div>
          <div style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
            {mockEvents.map((evt, i) => (
              <div key={i} style={{ padding: '12px 16px', background: 'var(--bg-workspace)', borderRadius: 8, display: 'flex', gap: 12, alignItems: 'flex-start' }}>
                <div style={{ marginTop: 2 }}>
                  {evt.type === 'warning' ? <AlertTriangle size={16} color="var(--color-warning)" /> : <Activity size={16} color="var(--primary)" />}
                </div>
                <div>
                  <div style={{ fontSize: 13, color: 'var(--text-primary)', lineHeight: 1.4 }}>{evt.message}</div>
                  <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 4 }}>{evt.time}</div>
                </div>
              </div>
            ))}
          </div>
        </div>

      </div>
      <style>{`
        @keyframes spin { 100% { transform: rotate(360deg); } }
        .spin { animation: spin 1s linear infinite; }
      `}</style>
    </div>
  );
}
