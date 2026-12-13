import { useState, useRef, useEffect, useMemo, Fragment } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { ChevronDown, ChevronUp, CornerDownLeft } from 'lucide-react';
import { AnimateIcon } from '@animate-ui/react/icons';
import { AutoHeight } from '@animate-ui/react/primitives/effects/auto-height';
import { ArrowDown01 } from '@/components/animate-ui/icons/hugeicons/arrow-down-01';
import { ArrowRight01 } from '@/components/animate-ui/icons/hugeicons/arrow-right-01';
import { Cancel01 } from '@/components/animate-ui/icons/hugeicons/cancel-01';
import { CheckmarkCircle02 } from '@/components/animate-ui/icons/hugeicons/checkmark-circle-02';
import { CircleQuestionMark } from '@/components/animate-ui/icons/hugeicons/circle-question-mark';
import { Logout01 } from '@/components/animate-ui/icons/hugeicons/logout-01';
import { Moon02 } from '@/components/animate-ui/icons/hugeicons/moon-02';
import { Notification01 } from '@/components/animate-ui/icons/hugeicons/notification-01';
import { Search01 } from '@/components/animate-ui/icons/hugeicons/search-01';
import { Settings02 } from '@/components/animate-ui/icons/hugeicons/settings-02';
import { Sun03 } from '@/components/animate-ui/icons/hugeicons/sun-03';
import { UserRound } from '@/components/animate-ui/icons/hugeicons/user-round';
import { useAppStore, AppNotification } from '@/store/appStore';
import { useLiveStore } from '@/store/liveStore';
import { useAlertStore } from '@/store/alertStore';
import { useSessionAlerts } from '@/lib/useSessionAlerts';
import { isPausedRun } from '@/lib/liveRun';
import { apiService } from '@/services/api';
import { wsService } from '@/services/websocket';
import { LiveIndicator } from '@/components/layout/LiveIndicator';
import { startTour } from '@/components/tour/tourStore';
import { ON_TONE, severityTone, toneColor, toneMix, toneTint, worstTone } from '@/lib/riskTone';
import { buildSearchIndex, searchIndex, type SearchResult, type SearchKind } from '@/lib/globalSearch';

// Result categories, not risk levels, so none of them uses a risk colour.
const KIND_COLOR: Record<SearchKind, string> = {
  IP: '#3b82f6', Activity: 'var(--risk-neutral)', Alert: 'var(--risk-neutral)', Finding: '#8b5cf6', Report: '#0ea5e9',
  Stage: 'var(--risk-neutral)', Page: 'var(--risk-neutral)',
};

/** Wraps every occurrence of the query tokens in <mark>, like find-in-document. */
function highlight(text: string, tokens: string[]) {
  if (!tokens.length) return text;
  const re = new RegExp(`(${tokens.map(t => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'gi');
  return text.split(re).map((part, i) => i % 2
    ? <mark key={i} style={{ background: '#fde68a', color: 'inherit', borderRadius: 2, padding: '0 1px' }}>{part}</mark>
    : <Fragment key={i}>{part}</Fragment>);
}

export function TopBar() {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const {
    searchOpen, setSearchOpen,
    userMenuOpen, setUserMenuOpen,
    notifPanelOpen, setNotifPanelOpen,
    notifications, markNotificationAsRead, syncNotificationsFromAlerts,
    addToast,
    userRole, currentUser, logout,
    isDark, toggleTheme,
  } = useAppStore();

  const { fetchAlerts, selectAlert } = useAlertStore();

  // The bell lists the current live run's alerts only (same scope as the dashboard and sidebar).
  // Badge = unread notifications in that list.
  const { alerts: runAlerts } = useSessionAlerts();
  const runNotifications = useMemo(() => {
    const ids = new Set(runAlerts.map((a) => `alert-${a.id}`));
    return notifications.filter((n) => !n.alertId || ids.has(n.id));
  }, [notifications, runAlerts]);
  const activeAlertsBadge = runNotifications.filter((n) => !n.read).length;
  // The count takes the colour of the worst severity it counts.
  const badgeTone = worstTone(runNotifications.filter((n) => !n.read).map((n) => n.severity));

  useEffect(() => {
    syncNotificationsFromAlerts(runAlerts);
  }, [runAlerts, syncNotificationsFromAlerts]);


  // Load alerts once on mount; rejoin a running live session after a page reload
  useEffect(() => {
    apiService.getLiveStatus()
      .then((status) => {
        useLiveStore.getState().setSession(status);
        // TopBar mounts once per page load, so no socket exists yet — connect whenever a session is running
        if (status.running || isPausedRun(status)) wsService.connect();   // a stopped run keeps its socket (resume)
      })
      .catch(() => { /* backend offline — Live Monitoring shows the retry banner */ });
    fetchAlerts();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Restore theme from persisted state on load
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', isDark ? 'dark' : 'light');
  }, [isDark]);

  const [searchValue, setSearchValue] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);
  const searchBoxRef = useRef<HTMLDivElement>(null);
  const resultsRef = useRef<HTMLDivElement>(null);
  // Results exist only after Enter; `searchedFor` is the query they belong to.
  const [results, setResults] = useState<SearchResult[] | null>(null);
  const [searchedFor, setSearchedFor] = useState('');
  const [activeIdx, setActiveIdx] = useState(0);

  const runSearch = () => {
    const q = searchValue.trim();
    if (!q) { setResults(null); return; }
    setResults(searchIndex(buildSearchIndex(), q));
    setSearchedFor(q);
    setActiveIdx(0);
  };

  const closeSearch = () => { setResults(null); setSearchOpen(false); searchRef.current?.blur(); };

  const openResult = (r: SearchResult) => {
    if (r.alertId) selectAlert(r.alertId);
    navigate(r.href);
    closeSearch();
  };

  const step = (dir: 1 | -1) => {
    if (!results?.length) return;
    setActiveIdx(i => (i + dir + results.length) % results.length);
  };

  const onSearchKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      // Same query already searched → Enter opens the highlighted match; otherwise search
      if (results?.length && searchValue.trim() === searchedFor) openResult(results[activeIdx]);
      else runSearch();
    } else if (e.key === 'ArrowDown' && results) { e.preventDefault(); step(1); }
    else if (e.key === 'ArrowUp' && results) { e.preventDefault(); step(-1); }
  };

  // Keep the highlighted result in view inside the dropdown only
  useEffect(() => {
    const box = resultsRef.current;
    const row = box?.querySelector<HTMLElement>(`[data-idx="${activeIdx}"]`);
    if (box && row) {
      if (row.offsetTop < box.scrollTop) box.scrollTop = row.offsetTop;
      else if (row.offsetTop + row.offsetHeight > box.scrollTop + box.clientHeight) box.scrollTop = row.offsetTop + row.offsetHeight - box.clientHeight;
    }
  }, [activeIdx, results]);

  const tokens = searchedFor.toLowerCase().split(/\s+/).filter(Boolean);
  const notifRef = useRef<HTMLDivElement>(null);
  const userRef = useRef<HTMLDivElement>(null);

  const handleNotificationClick = (n: AppNotification) => {
    markNotificationAsRead(n.id);
    setNotifPanelOpen(false);
    if (n.alertId) {
      selectAlert(n.alertId);
    }
    navigate('/alerts');
  };

  // Keyboard shortcut Ctrl+K
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'k') {
        e.preventDefault();
        setSearchOpen(true);
        setTimeout(() => searchRef.current?.focus(), 50);
      }
      if (e.key === 'Escape') {
        setSearchOpen(false);
        setResults(null);
        setUserMenuOpen(false);
        setNotifPanelOpen(false);
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [setSearchOpen, setUserMenuOpen, setNotifPanelOpen]);

  // Close dropdowns on outside click
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (notifRef.current && !notifRef.current.contains(e.target as Node)) setNotifPanelOpen(false);
      if (userRef.current && !userRef.current.contains(e.target as Node)) setUserMenuOpen(false);
      if (searchBoxRef.current && !searchBoxRef.current.contains(e.target as Node)) { setResults(null); setSearchOpen(false); }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [setNotifPanelOpen, setUserMenuOpen]);

  return (
    <header
      style={{
        position: 'fixed',
        top: 0,
        left: 'var(--sidebar-width)',
        right: 0,
        height: 'var(--topbar-height)',
        background: 'var(--topbar-bg)',
        backdropFilter: 'blur(12px)',
        borderBottom: '1px solid var(--topbar-border)',
        transition: 'left var(--transition-base)',
        display: 'flex',
        alignItems: 'center',
        padding: '0 24px',
        gap: '16px',
        zIndex: 90,
      }}
    >
      {/* Search Bar */}
      <div
        ref={searchBoxRef}
        data-tour="search"
        style={{
          flex: 1,
          maxWidth: 480,
          position: 'relative',
        }}
      >
        <AnimateIcon animateOnHover asChild>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '10px',
              background: searchOpen ? 'var(--bg-card)' : 'var(--bg-input)',
              border: `1px solid ${searchOpen ? 'var(--primary)' : 'var(--border-default)'}`,
              borderRadius: 10,
              padding: '0 14px',
              height: 40,
              transition: 'all var(--transition-base)',
              boxShadow: searchOpen ? '0 0 0 3px var(--primary-glow)' : 'none',
              cursor: 'text',
            }}
            onClick={() => {
              setSearchOpen(true);
              setTimeout(() => searchRef.current?.focus(), 50);
            }}
          >
            <Search01 size={15} color={searchOpen ? 'var(--primary)' : 'var(--text-muted)'} aria-hidden="true" />
            <input
              ref={searchRef}
              value={searchValue}
              onChange={(e) => setSearchValue(e.target.value)}
              onKeyDown={onSearchKey}
              placeholder="Search IPs, activities, alerts, findings, reports… (Enter)"
              style={{
                flex: 1,
                border: 'none',
                outline: 'none',
                background: 'transparent',
                fontSize: 13,
                color: 'var(--text-primary)',
                fontFamily: 'var(--font-sans)',
              }}
            />
            {searchValue ? (
              <>
              {results && results.length > 0 && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 2, flexShrink: 0 }}>
                  <span style={{ fontSize: 11, color: 'var(--text-muted)', fontFamily: 'var(--font-mono)', marginRight: 4, whiteSpace: 'nowrap' }}>
                    {activeIdx + 1} of {results.length}
                  </span>
                  <button type="button" aria-label="Previous match" title="Previous (↑)" onClick={(e) => { e.stopPropagation(); step(-1); }}
                    style={{ border: 'none', background: 'none', cursor: 'pointer', padding: 2, display: 'flex' }}>
                    <ChevronUp size={14} color="var(--text-secondary)" />
                  </button>
                  <button type="button" aria-label="Next match" title="Next (↓)" onClick={(e) => { e.stopPropagation(); step(1); }}
                    style={{ border: 'none', background: 'none', cursor: 'pointer', padding: 2, display: 'flex' }}>
                    <ChevronDown size={14} color="var(--text-secondary)" />
                  </button>
                </div>
              )}
              <AnimateIcon animateOnHover asChild>
              <button onClick={(e) => { e.stopPropagation(); setSearchValue(''); setResults(null); searchRef.current?.focus(); }} style={{ border: 'none', background: 'none', cursor: 'pointer', padding: 0, display: 'flex' }}>
                  <Cancel01 size={14} color="var(--text-muted)" aria-hidden="true" />
                </button>
            </AnimateIcon>
              </>
            ) : (
              <kbd
                style={{
                  fontSize: 10,
                  color: 'var(--text-muted)',
                  background: 'var(--border-subtle)',
                  border: '1px solid var(--border-default)',
                  borderRadius: 4,
                  padding: '2px 6px',
                  fontFamily: 'var(--font-mono)',
                  whiteSpace: 'nowrap',
                }}
              >
                Ctrl K
              </kbd>
            )}
          </div>
        </AnimateIcon>

        {results && (
          <div
            style={{
              position: 'absolute', top: 'calc(100% + 6px)', left: 0, right: 0,
              background: 'var(--bg-card)', border: '1px solid var(--border-default)', borderRadius: 12,
              boxShadow: 'var(--shadow-lg)', zIndex: 200, overflow: 'hidden',
            }}
          >
            <AutoHeight style={{ overflow: 'clip' }}>
              {results.length === 0 ? (
                <div style={{ padding: '18px 16px', fontSize: 13, color: 'var(--text-muted)', textAlign: 'center' }}>
                  No results found for “{searchedFor}”
                </div>
              ) : (
                <>
                  <div ref={resultsRef} style={{ maxHeight: 360, overflowY: 'auto', padding: 4, position: 'relative' }}>
                    {results.map((r, i) => (
                      <button
                        key={`${r.kind}-${r.href}-${r.title}-${i}`}
                        type="button"
                        data-idx={i}
                        onMouseEnter={() => setActiveIdx(i)}
                        onClick={() => openResult(r)}
                        style={{
                          width: '100%', display: 'flex', alignItems: 'flex-start', gap: 10, textAlign: 'left',
                          padding: '8px 10px', borderRadius: 8, border: 'none', cursor: 'pointer',
                          background: i === activeIdx ? 'var(--primary-light)' : 'transparent',
                        }}
                      >
                        <span style={{
                          flexShrink: 0, marginTop: 1, fontSize: 10, fontWeight: 700, letterSpacing: 0.3, textTransform: 'uppercase',
                          color: KIND_COLOR[r.kind], background: `color-mix(in srgb, ${KIND_COLOR[r.kind]} 10%, transparent)`, borderRadius: 4, padding: '2px 6px', minWidth: 58, textAlign: 'center',
                        }}>{r.kind}</span>
                        <span style={{ minWidth: 0, flex: 1 }}>
                          <span style={{ display: 'block', fontSize: 13, fontWeight: 600, color: 'var(--text-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {highlight(r.title, tokens)}
                          </span>
                          <span style={{ display: 'block', fontSize: 11.5, color: 'var(--text-muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {highlight(r.subtitle, tokens)}
                          </span>
                        </span>
                        {i === activeIdx && <CornerDownLeft size={13} color="var(--text-muted)" style={{ flexShrink: 0, marginTop: 3 }} />}
                      </button>
                    ))}
                  </div>
                  <div style={{ borderTop: '1px solid var(--border-subtle)', padding: '6px 12px', fontSize: 11, color: 'var(--text-muted)', display: 'flex', gap: 12 }}>
                    <span>↑ ↓ move</span><span>Enter open</span><span>Esc close</span>
                  </div>
                </>
              )}
            </AutoHeight>
          </div>
        )}
      </div>

      <div style={{ flex: 1 }} />

      {/* Live session state — visible on every page */}
      <LiveIndicator />

      {/* Guided tour of the current page */}
      <AnimateIcon animateOnHover asChild>
        <button
          type="button"
          onClick={() => startTour(pathname, pathname === '/')}
          title="Take a tour of this page"
          aria-label="Take a tour of this page"
          style={{ width: 38, height: 38, borderRadius: 10, border: '1px solid var(--border-default)', background: 'var(--bg-card)', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' }}
        >
          <CircleQuestionMark size={16} color="var(--text-secondary)" aria-hidden="true" />
        </button>
      </AnimateIcon>

      {/* Notifications */}
      <div ref={notifRef} data-tour="notifications" style={{ position: 'relative' }}>
        <AnimateIcon animateOnHover asChild>
          <button
            onClick={() => { setNotifPanelOpen(!notifPanelOpen); setUserMenuOpen(false); }}
            title={activeAlertsBadge > 0 ? `${activeAlertsBadge} active alerts` : 'Notifications'}
            style={{
              position: 'relative',
              width: 38,
              height: 38,
              borderRadius: 10,
              border: '1px solid var(--border-default)',
              background: notifPanelOpen ? 'var(--primary-light)' : 'var(--bg-card)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer',
              transition: 'all var(--transition-fast)',
            }}
          >
            <Notification01 size={16} color={notifPanelOpen ? 'var(--primary)' : 'var(--text-secondary)'} aria-hidden="true" />
            {activeAlertsBadge > 0 && (
              <span
                style={{
                  position: 'absolute',
                  top: -3,
                  right: -3,
                  minWidth: 18,
                  height: 18,
                  padding: '0 4px',
                  background: toneColor(badgeTone),
                  color: ON_TONE,
                  borderRadius: 999,
                  fontSize: 10,
                  fontWeight: 800,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  border: '2px solid var(--bg-card)',
                  boxShadow: `0 1px 4px ${toneMix(badgeTone, 40)}`,
                  lineHeight: 1,
                }}
              >
                {activeAlertsBadge > 9 ? '9+' : activeAlertsBadge}
              </span>
            )}
          </button>
        </AnimateIcon>

        {notifPanelOpen && (
          <div
            className="animate-slide-in-right"
            style={{
              position: 'absolute',
              top: 'calc(100% + 8px)',
              right: 0,
              width: 360,
              background: 'var(--bg-card)',
              borderRadius: 14,
              border: '1px solid var(--border-default)',
              boxShadow: 'var(--shadow-lg)',
              zIndex: 200,
              overflow: 'hidden',
            }}
          >
            <AutoHeight style={{ overflow: 'clip' }}>
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  padding: '14px 16px',
                  borderBottom: '1px solid var(--border-subtle)',
                  background: 'var(--bg-workspace)',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span style={{ fontWeight: 700, fontSize: 13, color: 'var(--text-primary)' }}>
                    Security Alerts
                  </span>
                  {activeAlertsBadge > 0 ? (
                    <span style={{
                      fontSize: 10,
                      background: toneTint(badgeTone),
                      color: toneColor(badgeTone),
                      padding: '1px 6px',
                      borderRadius: 999,
                      fontWeight: 700,
                    }}>
                      {activeAlertsBadge} active
                    </span>
                  ) : (
                    <span style={{
                      fontSize: 10,
                      background: 'rgba(16,185,129,0.1)',
                      color: 'var(--color-live)',
                      padding: '1px 6px',
                      borderRadius: 999,
                      fontWeight: 700,
                    }}>
                      {runNotifications.length === 0 ? 'None this run' : 'All read'}
                    </span>
                  )}
                </div>
              </div>

              <div style={{ maxHeight: 380, overflowY: 'auto' }}>
                {runNotifications.length > 0 ? (
                  runNotifications.map((n) => (
                    <div
                      key={n.id}
                      onClick={() => handleNotificationClick(n)}
                      style={{
                        display: 'flex',
                        gap: '12px',
                        padding: '12px 16px',
                        borderBottom: '1px solid var(--border-subtle)',
                        background: n.read ? 'transparent' : 'rgba(99,102,241,0.03)',
                        transition: 'background var(--transition-fast)',
                        cursor: 'pointer',
                      }}
                      onMouseEnter={(e) => (e.currentTarget.style.background = 'var(--bg-workspace)')}
                      onMouseLeave={(e) => (e.currentTarget.style.background = n.read ? 'transparent' : 'rgba(99,102,241,0.03)')}
                    >
                      <div
                        style={{
                          width: 9,
                          height: 9,
                          borderRadius: '50%',
                          background: n.read ? 'var(--border-default)' : toneColor(severityTone(n.severity)),
                          marginTop: 4,
                          flexShrink: 0,
                          boxShadow: n.read ? 'none' : `0 0 6px ${toneColor(severityTone(n.severity))}`,
                        }}
                      />
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                          <div style={{
                            fontSize: 13,
                            fontWeight: n.read ? 500 : 700,
                            color: 'var(--text-primary)',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap'
                          }}>
                            {n.title}
                          </div>
                          <span style={{
                            fontSize: 9,
                            fontWeight: 800,
                            textTransform: 'uppercase',
                            color: toneColor(severityTone(n.severity)),
                            background: toneTint(severityTone(n.severity)),
                            padding: '1px 5px',
                            borderRadius: 4,
                            flexShrink: 0
                          }}>
                            {n.severity}
                          </span>
                        </div>
                        <div style={{
                          fontSize: 12,
                          color: 'var(--text-muted)',
                          marginTop: 2,
                          lineHeight: 1.4,
                          display: '-webkit-box',
                          WebkitLineClamp: 2,
                          WebkitBoxOrient: 'vertical',
                          overflow: 'hidden',
                        }}>
                          {n.desc}
                        </div>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 6 }}>
                          <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>{n.time}</span>
                          {n.status && (
                            <span style={{
                              fontSize: 10,
                              fontWeight: 700,
                              color: n.status === 'RESOLVED' ? toneColor('ok') : n.status === 'OPEN' ? 'var(--text-primary)' : 'var(--text-secondary)',
                            }}>
                              {n.status}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  ))
                ) : (
                  <div style={{ padding: '32px 16px', textAlign: 'center', color: 'var(--text-muted)' }}>
                    <CheckmarkCircle02 size={24} color="var(--color-live)" style={{ display: 'block', margin: '0 auto 8px' }} aria-hidden="true" />
                    <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-primary)' }}>No active notifications</div>
                    <div style={{ fontSize: 12, marginTop: 2 }}>No alerts in the current run.</div>
                  </div>
                )}
              </div>

              {/* Footer with Alert Page Redirect */}
              <div style={{
                padding: '10px 16px',
                borderTop: '1px solid var(--border-subtle)',
                background: 'var(--bg-workspace)',
                textAlign: 'center',
              }}>
                <AnimateIcon animateOnHover asChild>
                  <button
                    onClick={() => {
                      setNotifPanelOpen(false);
                      navigate('/alerts');
                    }}
                    style={{
                      fontSize: 12,
                      fontWeight: 600,
                      color: 'var(--primary)',
                      background: 'none',
                      border: 'none',
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 6,
                    }}
                  >
                    <span>Go to Alert Management Center</span>
                    <ArrowRight01 size={13} aria-hidden="true" />
                  </button>
                </AnimateIcon>
              </div>
            </AutoHeight>
          </div>
        )}
      </div>

      {/* Theme Toggle */}
      <AnimateIcon animateOnHover asChild>
        <button
          id="theme-toggle-btn"
          onClick={toggleTheme}
          title={isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
          style={{
            width: 38,
            height: 38,
            borderRadius: 10,
            border: '1px solid var(--border-default)',
            background: isDark ? 'rgba(129,140,248,0.1)' : 'var(--bg-card)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            cursor: 'pointer',
            transition: 'all var(--transition-fast)',
          }}
          onMouseEnter={(e) => (e.currentTarget.style.background = 'var(--primary-light)')}
          onMouseLeave={(e) => (e.currentTarget.style.background = isDark ? 'rgba(129,140,248,0.1)' : 'var(--bg-card)')}
        >
          {isDark
            ? <Sun03 size={15} color="var(--color-warning)" aria-hidden="true" />
            : <Moon02 size={15} color="var(--text-secondary)" aria-hidden="true" />}
        </button>
      </AnimateIcon>

      {/* User Menu */}
      <div ref={userRef} style={{ position: 'relative' }}>
        <button
          onClick={() => { setUserMenuOpen(!userMenuOpen); setNotifPanelOpen(false); }}
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
            padding: '6px 12px 6px 6px',
            borderRadius: 10,
            border: '1px solid var(--border-default)',
            background: userMenuOpen ? 'var(--primary-light)' : 'var(--bg-card)',
            cursor: 'pointer',
            transition: 'all var(--transition-fast)',
          }}
          onMouseEnter={(e) => (e.currentTarget.style.background = 'var(--bg-card-hover)')}
          onMouseLeave={(e) => (e.currentTarget.style.background = userMenuOpen ? 'var(--primary-light)' : 'var(--bg-card)')}
        >
          <div
            style={{
              width: 30,
              height: 30,
              borderRadius: 8,
              background: '#6366f1',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
            }}
          >
            <span style={{ fontSize: 12, fontWeight: 700, color: 'white' }}>
              {currentUser
                ? currentUser.name.split(' ').map((n) => n[0]).join('').slice(0, 2).toUpperCase()
                : (userRole === 'admin' ? 'AD' : 'SA')}
            </span>
          </div>
          <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-primary)' }}>
            {currentUser?.name || (userRole === 'admin' ? 'Administrator' : 'SOC Analyst')}
          </span>
          <span style={{ display: 'flex', transition: 'transform var(--transition-fast)', transform: userMenuOpen ? 'rotate(180deg)' : 'none' }}>
            <ArrowDown01 size={14} color="var(--text-muted)" aria-hidden="true" />
          </span>
        </button>

        {userMenuOpen && (
          <div
            className="animate-slide-in-right"
            style={{
              position: 'absolute',
              top: 'calc(100% + 8px)',
              right: 0,
              width: 220,
              background: 'var(--bg-card)',
              borderRadius: 12,
              border: '1px solid var(--border-default)',
              boxShadow: 'var(--shadow-lg)',
              zIndex: 200,
              overflow: 'hidden',
            }}
          >
            <AutoHeight style={{ overflow: 'clip' }}>
              <div style={{ padding: '12px 14px', borderBottom: '1px solid var(--border-subtle)' }}>
                <div style={{ fontSize: 13, fontWeight: 600 }}>
                  {currentUser?.name || (userRole === 'admin' ? 'Administrator' : 'SOC Analyst')}
                </div>
                <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 2 }}>
                  {currentUser?.email || (userRole === 'admin' ? 'admin@nextrace.ai' : 'analyst@nextrace.ai')}
                </div>
                <div style={{ fontSize: 10, color: 'var(--primary)', marginTop: 4, fontWeight: 600 }}>
                  Role: {currentUser?.role || (userRole === 'admin' ? 'Admin' : 'SOC Analyst')}
                </div>
              </div>
              {[
                { icon: UserRound, label: 'Profile' },
                { icon: Settings02, label: 'Settings' },
              ].map(({ icon: Icon, label }) => (
                <AnimateIcon key={label} animateOnHover asChild>
                  <button
                    onClick={() => addToast(`${label} — coming in a future update.`, 'info')}
                    style={{
                      width: '100%',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '10px',
                      padding: '10px 14px',
                      background: 'none',
                      border: 'none',
                      cursor: 'pointer',
                      fontSize: 13,
                      color: 'var(--text-secondary)',
                      transition: 'background var(--transition-fast)',
                      textAlign: 'left',
                    }}
                    onMouseEnter={(e) => (e.currentTarget.style.background = 'var(--bg-workspace)')}
                    onMouseLeave={(e) => (e.currentTarget.style.background = 'none')}
                  >
                    <Icon size={14} aria-hidden="true" />
                    {label}
                  </button>
                </AnimateIcon>
              ))}
              <div style={{ borderTop: '1px solid var(--border-subtle)' }}>
                <AnimateIcon animateOnHover asChild>
                  <button
                    onClick={() => logout()}
                    style={{
                      width: '100%',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '10px',
                      padding: '10px 14px',
                      background: 'none',
                      border: 'none',
                      cursor: 'pointer',
                      fontSize: 13,
                      color: 'var(--color-critical)',
                      transition: 'background var(--transition-fast)',
                      textAlign: 'left',
                    }}
                    onMouseEnter={(e) => (e.currentTarget.style.background = 'var(--color-critical-light)')}
                    onMouseLeave={(e) => (e.currentTarget.style.background = 'none')}
                  >
                    <Logout01 size={14} aria-hidden="true" />
                    Sign Out
                  </button>
                </AnimateIcon>
              </div>
            </AutoHeight>
          </div>
        )}
      </div>
    </header>
  );
}
