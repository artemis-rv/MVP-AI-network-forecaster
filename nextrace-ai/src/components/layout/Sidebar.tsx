import { useState, useEffect } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import {
  LayoutGrid, Radar, TrendingUp, Bell,
  Database, FileText, ShieldCheck, Activity, Zap, Target,
  ChevronDown, ChevronLeft, ChevronRight, BarChart3, type LucideIcon
} from 'lucide-react';
import { useAppStore } from '@/store/appStore';
import { useAlertStore } from '@/store/alertStore';
import { useSessionAlerts } from '@/lib/useSessionAlerts';
import { toneColor, worstTone } from '@/lib/riskTone';
import './sidebar.css';

interface NavItem { id: string; label: string; icon: LucideIcon; path: string; badge?: number }

export function Sidebar() {
  const { setActivePage, userRole, sidebarCollapsed, setSidebarCollapsed } = useAppStore();
  const { fetchStats, fetchAlerts } = useAlertStore();
  const { stats: runStats, alerts: runAlerts } = useSessionAlerts();

  useEffect(() => {
    fetchStats();
    fetchAlerts();
    const interval = setInterval(() => {
      fetchStats();
      fetchAlerts();
    }, 10000);
    return () => clearInterval(interval);
  }, [fetchStats, fetchAlerts]);

  // Current live run only, the same scope as the dashboard
  const activeAlertsBadge = runStats.open + runStats.in_progress;
  // The count takes the colour of the worst severity it counts.
  const badgeTone = worstTone(runAlerts.filter(a => a.status === 'OPEN' || a.status === 'IN_PROGRESS').map(a => a.severity));

  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({
    live: true,
    historical: true,
    system: true,
    adminOperations: true,
    research: true,
  });

  const researchGroup = {
    id: 'research',
    title: 'Model Research',
    items: [
      { id: 'model-benchmark', label: 'Model Benchmark', icon: BarChart3, path: '/model-benchmark' },
    ]
  };

  const filteredNavGroups = userRole === 'admin'
    ? [
      {
        id: 'adminOperations',
        title: 'Admin Operations',
        items: [
          { id: 'overview', label: 'Dashboard', icon: LayoutGrid, path: '/' },
          { id: 'reports', label: 'View Reports', icon: FileText, path: '/reports' },
        ]
      },
      {
        id: 'system',
        title: 'System Management',
        items: [
          { id: 'admin', label: 'User Management', icon: ShieldCheck, path: '/admin' },
          { id: 'system-status', label: 'System Health', icon: Activity, path: '/system-status' },
        ]
      },
      researchGroup
    ]
    : [
      {
        id: 'live',
        title: 'Live Operations',
        items: [
          { id: 'overview', label: 'Dashboard', icon: LayoutGrid, path: '/' },
          { id: 'live-monitoring', label: 'Live Monitoring', icon: Radar, path: '/live-monitoring' },
          { id: 'attack-prediction', label: 'Attack Prediction', icon: TrendingUp, path: '/attack-prediction' },
          { id: 'path-forecaster', label: 'Attack Path Forecaster', icon: Target, path: '/simulation' },
          { id: 'alerts', label: 'Alerts', icon: Bell, path: '/alerts', badge: activeAlertsBadge > 0 ? activeAlertsBadge : undefined },
        ]
      },
      {
        id: 'historical',
        title: 'Historical',
        items: [
          { id: 'historical-pcap', label: 'Historical PCAP', icon: Database, path: '/historical-pcap' },
          { id: 'reports', label: 'Reports', icon: FileText, path: '/reports' },
        ]
      },
      researchGroup
    ];

  const toggleGroup = (id: string) => {
    setExpandedGroups(prev => ({ ...prev, [id]: !prev[id] }));
  };

  return (
    <aside style={{ '--count-tone': toneColor(badgeTone) } as React.CSSProperties} data-tour="sidebar" className={`soc-side${sidebarCollapsed ? ' is-collapsed' : ''}`}>
      <div className="sd-brand">
        <div className="sd-mark"><Zap size={18} strokeWidth={2} aria-hidden="true" /></div>
        {!sidebarCollapsed && <div className="sd-name">NEXTRACE AI</div>}
        <button
          type="button"
          className="sd-toggle"
          onClick={() => setSidebarCollapsed(!sidebarCollapsed)}
          title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
        >
          {sidebarCollapsed ? <ChevronRight size={16} /> : <ChevronLeft size={16} />}
        </button>
      </div>

      <nav className="sd-nav" aria-label="Main">
        {filteredNavGroups.map(group => {
          // The icon rail has no group headers, so it always shows every item
          const open = sidebarCollapsed || expandedGroups[group.id];
          const hiddenCount = group.items.reduce((n, item: NavItem) => n + (item.badge ?? 0), 0);
          return (
            <div key={group.id}>
              {!sidebarCollapsed && (
                <button type="button" className="sd-group-head" aria-expanded={open} aria-label={!open && hiddenCount > 0 ? `${group.title}, ${hiddenCount} unresolved` : undefined} onClick={() => toggleGroup(group.id)}>
                  <span>{group.title}</span>
                  {/* A folded group must not hide that alerts are waiting */}
                  {!open && hiddenCount > 0 && <span className="sd-count">{hiddenCount}</span>}
                  <ChevronDown size={14} aria-hidden="true" />
                </button>
              )}
              <div className="sd-group-body" data-open={open}>
                <div>
                  {group.items.map(item => (
                    <SidebarNavItem key={item.id} item={item} onNavigate={() => setActivePage(item.id)} collapsed={sidebarCollapsed} />
                  ))}
                </div>
              </div>
            </div>
          );
        })}
      </nav>

      {!sidebarCollapsed && <div className="sd-foot">v0.1.0 (Demo)</div>}
    </aside>
  );
}

function SidebarNavItem({ item, onNavigate, collapsed }: { item: NavItem; onNavigate: () => void; collapsed: boolean }) {
  const location = useLocation();
  const isActive = item.path === '/'
    ? location.pathname === '/'
    : location.pathname.startsWith(item.path);
  const name = item.badge ? `${item.label}, ${item.badge} unresolved` : item.label;

  return (
    <NavLink
      to={item.path}
      onClick={onNavigate}
      className={`sd-item${isActive ? ' is-active' : ''}`}
      title={collapsed ? name : undefined}
      aria-label={collapsed || item.badge ? name : undefined}
    >
      <item.icon size={18} strokeWidth={1.75} aria-hidden="true" />
      {!collapsed && <span className="sd-item-label">{item.label}</span>}
      {item.badge ? <span className="sd-count">{item.badge}</span> : null}
    </NavLink>
  );
}
