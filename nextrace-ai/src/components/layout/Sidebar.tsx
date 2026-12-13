import { useState, useEffect } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { ChevronDown } from 'lucide-react';
import { AnimateIcon, type IconProps } from '@animate-ui/react/icons';
import { Highlight, Provider, TriggerIcon } from '@animate-ui/react/primitives/sidebar';
import { Root as Collapsible, CollapsibleContent, CollapsibleTrigger } from '@animate-ui/react/primitives/radix-ui/collapsible';
import { LayoutDashboard } from '@/components/animate-ui/icons/hugeicons/layout-dashboard';
import { RadioTower } from '@/components/animate-ui/icons/hugeicons/radio-tower';
import { TrendingUp } from '@/components/animate-ui/icons/hugeicons/trending-up';
import { Route } from '@/components/animate-ui/icons/hugeicons/route';
import { Notification01 } from '@/components/animate-ui/icons/hugeicons/notification-01';
import { FolderClock } from '@/components/animate-ui/icons/hugeicons/folder-clock';
import { ClipboardList } from '@/components/animate-ui/icons/hugeicons/clipboard-list';
import { ChartColumn } from '@/components/animate-ui/icons/hugeicons/chart-column';
import { Users } from '@/components/animate-ui/icons/hugeicons/users';
import { Activity01 } from '@/components/animate-ui/icons/hugeicons/activity-01';
import { Flash } from '@/components/animate-ui/icons/hugeicons/flash';
import { PanelLeftClose } from '@/components/animate-ui/icons/hugeicons/panel-left-close';
import { PanelLeftOpen } from '@/components/animate-ui/icons/hugeicons/panel-left-open';
import { useAppStore } from '@/store/appStore';
import { useAlertStore } from '@/store/alertStore';
import { useSessionAlerts } from '@/lib/useSessionAlerts';
import { toneColor, worstTone } from '@/lib/riskTone';
import './sidebar.css';

type NavIcon = React.ComponentType<Pick<IconProps<string>, 'size' | 'aria-hidden'>>;
interface NavItem { id: string; label: string; icon: NavIcon; path: string; badge?: number }

export function Sidebar() {
  const { setActivePage, userRole, sidebarCollapsed, setSidebarCollapsed } = useAppStore();
  // Both TriggerIcon slots take it: below 768px the primitive tracks its own mobile sheet, not this sidebar.
  const toggleIcon = sidebarCollapsed ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={16} />;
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
      { id: 'model-benchmark', label: 'Model Benchmark', icon: ChartColumn, path: '/model-benchmark' },
    ]
  };

  const filteredNavGroups = userRole === 'admin'
    ? [
      {
        id: 'adminOperations',
        title: 'Admin Operations',
        items: [
          { id: 'overview', label: 'Dashboard', icon: LayoutDashboard, path: '/' },
          { id: 'reports', label: 'View Reports', icon: ClipboardList, path: '/reports' },
        ]
      },
      {
        id: 'system',
        title: 'System Management',
        items: [
          { id: 'admin', label: 'User Management', icon: Users, path: '/admin' },
          { id: 'system-status', label: 'System Health', icon: Activity01, path: '/system-status' },
        ]
      },
      researchGroup
    ]
    : [
      {
        id: 'live',
        title: 'Live Operations',
        items: [
          { id: 'overview', label: 'Dashboard', icon: LayoutDashboard, path: '/' },
          { id: 'live-monitoring', label: 'Live Monitoring', icon: RadioTower, path: '/live-monitoring' },
          { id: 'attack-prediction', label: 'Attack Prediction', icon: TrendingUp, path: '/attack-prediction' },
          { id: 'path-forecaster', label: 'Attack Path Forecaster', icon: Route, path: '/simulation' },
          { id: 'alerts', label: 'Alerts', icon: Notification01, path: '/alerts', badge: activeAlertsBadge > 0 ? activeAlertsBadge : undefined },
        ]
      },
      {
        id: 'historical',
        title: 'Historical',
        items: [
          { id: 'historical-pcap', label: 'Historical PCAP', icon: FolderClock, path: '/historical-pcap' },
          { id: 'reports', label: 'Reports', icon: ClipboardList, path: '/reports' },
        ]
      },
      researchGroup
    ];

  const toggleGroup = (id: string) => {
    setExpandedGroups(prev => ({ ...prev, [id]: !prev[id] }));
  };

  return (
    // The provider adds the Ctrl/Cmd+B shortcut; display: contents keeps it out of the page layout.
    <Provider open={!sidebarCollapsed} onOpenChange={open => setSidebarCollapsed(!open)} style={{ display: 'contents' }}>
      <aside style={{ '--count-tone': toneColor(badgeTone) } as React.CSSProperties} data-tour="sidebar" className={`soc-side${sidebarCollapsed ? ' is-collapsed' : ''}`}>
        <div className="sd-brand">
          <AnimateIcon animateOnHover asChild>
            <div className="sd-mark"><Flash size={18} aria-hidden="true" /></div>
          </AnimateIcon>
          {!sidebarCollapsed && <div className="sd-name">NEXTRACE AI</div>}
          <AnimateIcon animateOnHover asChild>
            <button
              type="button"
              className="sd-toggle"
              onClick={() => setSidebarCollapsed(!sidebarCollapsed)}
              title={sidebarCollapsed ? 'Expand sidebar (Ctrl+B)' : 'Collapse sidebar (Ctrl+B)'}
              aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            >
              <TriggerIcon open={toggleIcon} closed={toggleIcon} />
            </button>
          </AnimateIcon>
        </div>

        <nav className="sd-nav" aria-label="Main">
          <Highlight className="sd-groups">
            {filteredNavGroups.map(group => {
              // The icon rail has no group headers, so it always shows every item
              const open = sidebarCollapsed || expandedGroups[group.id];
              const hiddenCount = group.items.reduce((n, item: NavItem) => n + (item.badge ?? 0), 0);
              return (
                <Collapsible key={group.id} open={open} onOpenChange={() => toggleGroup(group.id)}>
                  {!sidebarCollapsed && (
                    <CollapsibleTrigger className="sd-group-head" aria-label={!open && hiddenCount > 0 ? `${group.title}, ${hiddenCount} unresolved` : undefined}>
                      <span>{group.title}</span>
                      {/* A folded group must not hide that alerts are waiting */}
                      {!open && hiddenCount > 0 && <span className="sd-count">{hiddenCount}</span>}
                      <ChevronDown size={14} aria-hidden="true" />
                    </CollapsibleTrigger>
                  )}
                  <CollapsibleContent>
                    <div className="sd-group-body">
                      {group.items.map(item => (
                        <div key={item.id} className="sd-item-host">
                          <SidebarNavItem item={item} onNavigate={() => setActivePage(item.id)} collapsed={sidebarCollapsed} />
                        </div>
                      ))}
                    </div>
                  </CollapsibleContent>
                </Collapsible>
              );
            })}
          </Highlight>
        </nav>

        {!sidebarCollapsed && <div className="sd-foot">v0.1.0 (Demo)</div>}
      </aside>
    </Provider>
  );
}

function SidebarNavItem({ item, onNavigate, collapsed }: { item: NavItem; onNavigate: () => void; collapsed: boolean }) {
  const location = useLocation();
  const isActive = item.path === '/'
    ? location.pathname === '/'
    : location.pathname.startsWith(item.path);
  const name = item.badge ? `${item.label}, ${item.badge} unresolved` : item.label;

  return (
    <AnimateIcon animateOnHover asChild>
      <NavLink
        to={item.path}
        onClick={onNavigate}
        className={`sd-item${isActive ? ' is-active' : ''}`}
        data-sidebar="menu-button"
        title={collapsed ? name : undefined}
        aria-label={collapsed || item.badge ? name : undefined}
      >
        <item.icon size={18} aria-hidden="true" />
        {!collapsed && <span className="sd-item-label">{item.label}</span>}
        {item.badge ? <span className="sd-count">{item.badge}</span> : null}
      </NavLink>
    </AnimateIcon>
  );
}
