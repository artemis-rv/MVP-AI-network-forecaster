import { useNavigate } from 'react-router-dom';
import { 
  Users, Server, ShieldCheck,
  Cpu, Database
} from 'lucide-react';
import { useAppStore } from '@/store/appStore';
import {
  CORE_SERVICES as mockSystemHealth, RECENT_ACTIVITY as mockRecentActivity, ADMIN_CARDS,
} from '@/data/adminSampleData';
import { AnimateIcon } from '@animate-ui/react/icons';
import { Activity01 } from '@/components/animate-ui/icons/hugeicons/activity-01';
import { ClipboardList } from '@/components/animate-ui/icons/hugeicons/clipboard-list';
import { Users as UsersIcon } from '@/components/animate-ui/icons/hugeicons/users';
import { HoverInfo, HoverFacts } from '@/components/ui/motion/HoverInfo';

export function AdminDashboardPage() {
  const navigate = useNavigate();
  const { users } = useAppStore();
  const activeSoc = users.filter((u) => u.role === 'SOC Analyst' && u.status === 'Active');
  const activeSocCount = activeSoc.length;
  const sampleHint = 'Sample value, not a measurement of the running system.';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, overflow: 'hidden' }}>
      <div style={{ flex: 1, overflowY: 'auto', padding: '24px 32px', maxWidth: 1400, margin: '0 auto', width: '100%' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 24 }}>
          <div>
            <h1 style={{ fontSize: 24, fontWeight: 800, color: 'var(--text-primary)' }}>Admin Dashboard</h1>
            <p style={{ fontSize: 13, color: 'var(--text-muted)' }}>System overview, health, and user activity.</p>
          </div>
          <div style={{ display: 'flex', gap: 12 }}>
            <AnimateIcon animateOnHover asChild>
              <button onClick={() => navigate('/admin')} style={{ background: 'var(--bg-card)', border: '1px solid var(--border-default)', padding: '8px 16px', borderRadius: 8, fontSize: 13, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                <UsersIcon size={16} aria-hidden="true" /> Manage Users
              </button>
            </AnimateIcon>
            <AnimateIcon animateOnHover asChild>
              <button onClick={() => navigate('/system-status')} style={{ background: 'var(--bg-card)', border: '1px solid var(--border-default)', padding: '8px 16px', borderRadius: 8, fontSize: 13, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                <Activity01 size={16} aria-hidden="true" /> System Health
              </button>
            </AnimateIcon>
          </div>
        </div>

        {/* KPI Cards */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 16, marginBottom: 24 }}>
          {[
            { label: 'Active SOC Analysts', value: String(activeSocCount), icon: <Users size={20} color="var(--primary)" />, bg: 'var(--primary-light)',
              card: <HoverFacts
                title="Active SOC analysts"
                rows={activeSoc.slice(0, 5).map((u): [string, string] => [u.email, u.lastActive])}
                hint={activeSocCount > 5 ? `and ${activeSocCount - 5} more` : activeSocCount === 0 ? 'No active SOC analyst accounts.' : 'Account and last activity.'}
              /> },
            { label: 'Active Data Sources', value: ADMIN_CARDS.dataSources, icon: <Database size={20} color="var(--color-warning)" />, bg: 'var(--color-warning-light)',
              card: <HoverFacts title="Active Data Sources" hint={sampleHint} /> },
            { label: 'Running Analysis Jobs', value: ADMIN_CARDS.runningJobs, icon: <Cpu size={20} color="var(--color-live)" />, bg: 'var(--color-live-light)',
              card: <HoverFacts title="Running Analysis Jobs" hint={sampleHint} /> },
            { label: 'System Status', value: ADMIN_CARDS.systemStatus, icon: <ShieldCheck size={20} color="var(--color-safe)" />, bg: 'var(--color-safe-light)',
              card: <HoverFacts title="Core services" rows={mockSystemHealth.map((h): [string, string] => [h.service, h.status])} hint={sampleHint} /> },
          ].map((kpi, i) => (
            <HoverInfo key={i} content={kpi.card}>
              <div tabIndex={0} style={{ background: 'var(--bg-card)', border: '1px solid var(--border-default)', borderRadius: 12, padding: 20, display: 'flex', alignItems: 'center', gap: 16 }}>
                <div style={{ width: 48, height: 48, borderRadius: 12, background: kpi.bg, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  {kpi.icon}
                </div>
                <div>
                  <div style={{ fontSize: 12, color: 'var(--text-secondary)', fontWeight: 600 }}>{kpi.label}</div>
                  <div style={{ fontSize: 24, fontWeight: 800, color: 'var(--text-primary)' }}>{kpi.value}</div>
                </div>
              </div>
            </HoverInfo>
          ))}
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 24 }}>
          {/* System Health */}
          <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border-default)', borderRadius: 12, overflow: 'hidden' }}>
            <div style={{ padding: '16px 20px', borderBottom: '1px solid var(--border-subtle)', background: 'var(--bg-workspace)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <AnimateIcon animateOnHover asChild>
                <h2 style={{ fontSize: 14, fontWeight: 700, color: 'var(--text-primary)', display: 'flex', alignItems: 'center', gap: 8 }}>
                  <Activity01 size={16} color="var(--primary)" aria-hidden="true" /> Core Services Health
                </h2>
              </AnimateIcon>
              <button onClick={() => navigate('/system-status')} style={{ background: 'transparent', border: 'none', color: 'var(--primary)', fontSize: 12, fontWeight: 600, cursor: 'pointer' }}>View All</button>
            </div>
            <div style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
              {mockSystemHealth.map((s, i) => (
                <div key={i} style={{ padding: 12, background: 'var(--bg-workspace)', borderRadius: 8, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                    <Server size={16} color="var(--text-secondary)" />
                    <span style={{ fontSize: 13, fontWeight: 600 }}>{s.service}</span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                    <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>Uptime: {s.uptime}</span>
                    <span style={{ background: 'var(--color-safe-light)', color: 'var(--color-safe)', padding: '4px 10px', borderRadius: 999, fontSize: 11, fontWeight: 700 }}>{s.status}</span>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Recent Activity */}
          <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border-default)', borderRadius: 12, overflow: 'hidden' }}>
            <div style={{ padding: '16px 20px', borderBottom: '1px solid var(--border-subtle)', background: 'var(--bg-workspace)' }}>
              <AnimateIcon animateOnHover asChild>
                <h2 style={{ fontSize: 14, fontWeight: 700, color: 'var(--text-primary)', display: 'flex', alignItems: 'center', gap: 8 }}>
                  <ClipboardList size={16} color="var(--primary)" aria-hidden="true" /> Recent Audit Log
                </h2>
              </AnimateIcon>
            </div>
            <div style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
              {mockRecentActivity.map((log, i) => (
                <div key={i} style={{ padding: 12, background: 'var(--bg-workspace)', borderRadius: 8, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <div>
                    <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-primary)' }}>{log.action}</div>
                    <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 4 }}>User: <span style={{ color: 'var(--primary)', fontWeight: 600 }}>{log.user}</span></div>
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--text-secondary)', fontWeight: 600 }}>
                    {log.time}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
