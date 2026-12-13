import type { Alert, AlertStatus } from '@/types/alert';
import { RotateCcw, Layers } from 'lucide-react';
import { Root as Collapsible, CollapsibleContent, CollapsibleTrigger } from '@animate-ui/react/primitives/radix-ui/collapsible';
import { AutoHeight } from '@animate-ui/react/primitives/effects/auto-height';
import { AnimateIcon } from '@animate-ui/react/icons';
import { ArrowDown01 } from '@/components/animate-ui/icons/hugeicons/arrow-down-01';
import { CheckmarkCircle02 } from '@/components/animate-ui/icons/hugeicons/checkmark-circle-02';
import { Copy01 } from '@/components/animate-ui/icons/hugeicons/copy-01';
import { Play } from '@/components/animate-ui/icons/hugeicons/play';
import { Search01 } from '@/components/animate-ui/icons/hugeicons/search-01';
import { useNavigate } from 'react-router-dom';
import { useLiveStore } from '@/store/liveStore';
import { useAppStore } from '@/store/appStore';
import { alertView, liveActivityOf } from '@/lib/socPlaybook';
import { SeverityPill, StatusPill } from './AlertPills';
import { severityTone, toneColor, toneTint } from '@/lib/riskTone';

interface AlertDetailsProps {
  alert: Alert;
  onAcknowledge: (id: string) => void;
  onResolve: (id: string) => void;
  onReopen: (id: string) => void;
  onUpdateStatus: (id: string, status: AlertStatus) => void;
}

type Priority = 'IMMEDIATE' | 'NEXT' | 'FOLLOW-UP';

interface ParsedAction { line: string; priority: Priority; action: string; rationale?: string }

/**
 * recommended_actions are produced by socPlaybook.actionLine(): "[Immediate|Next|Follow-up] action — rationale".
 * Immediate → IMMEDIATE, Next → NEXT, anything later / follow-up → FOLLOW-UP. Unlabelled lines are treated as NEXT.
 */
function parseAction(line: string): ParsedAction {
  const m = line.match(/^\[([^\]]+)\]\s*(.*?)(?:\s—\s(.*))?$/);
  if (!m) return { line, priority: 'NEXT', action: line };
  const tag = m[1].trim().toLowerCase();
  const priority: Priority = tag.startsWith('immediate') ? 'IMMEDIATE' : tag.startsWith('next') ? 'NEXT' : 'FOLLOW-UP';
  return { line, priority, action: m[2] || line, rationale: m[3] };
}

/** affected_assets come from socPlaybook.assetLine(): "ip (role) — impact". */
function parseAsset(line: string): { host: string; role?: string; impact?: string } {
  const [head, ...rest] = line.split(' — ');
  const m = head.match(/^(.*?)\s*\(([^)]*)\)\s*$/);
  return { host: m ? m[1] : head, role: m?.[2], impact: rest.length ? rest.join(' — ') : undefined };
}

// "Immediate" is coloured by the alert's severity, not by the priority itself.
const PRIORITY_PILL: Record<Exclude<Priority, 'IMMEDIATE'>, string> = {
  NEXT: 'at-pill--next', 'FOLLOW-UP': 'at-pill--followup',
};

/** Secondary section of the sheet, closed by default. */
function DetailSection({ title, children }: { title: React.ReactNode; children: React.ReactNode }) {
  return (
    <Collapsible className="at-details">
      <AnimateIcon animateOnHover asChild>
        <CollapsibleTrigger type="button" className="at-details__trigger">
          <span>{title}</span>
          <ArrowDown01 size={16} aria-hidden="true" className="at-details__chevron" />
        </CollapsibleTrigger>
      </AnimateIcon>
      <CollapsibleContent>
        <div className="at-details__body">{children}</div>
      </CollapsibleContent>
    </Collapsible>
  );
}

export function AlertDetails({ alert: stored, onAcknowledge, onResolve, onReopen, onUpdateStatus }: AlertDetailsProps) {
  const navigate = useNavigate();
  const { addToast } = useAppStore();
  // While the activity behind this alert is still in the current run, show its live state (counts,
  // assets and actions grow with it). Ids restart every run, so older alerts keep their stored snapshot.
  const activity = useLiveStore(st => liveActivityOf(stored, st.runStartedAt, st.activities));
  const alert = alertView(stored, activity);

  function handleInvestigate() {
    if (!alert.source_ip) return;
    const params = new URLSearchParams({
      ip: alert.source_ip,
      source: 'alert',
      alertId: alert.id,
    });
    navigate(`/attack-prediction?${params.toString()}`);
  }

  function formatTime(ts: string) {
    const d = new Date(ts);
    return isNaN(d.getTime()) ? ts : d.toLocaleString('en-US', {
      month: 'short', day: 'numeric',
      hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false
    });
  }

  function copyAction(a: ParsedAction) {
    const text = a.rationale ? `${a.action} — ${a.rationale}` : a.action;
    if (!navigator.clipboard) {
      addToast('Clipboard is not available in this browser', 'error');
      return;
    }
    navigator.clipboard.writeText(text).then(
      () => addToast('Recommended action copied', 'success'),
      () => addToast('Could not copy the action', 'error'),
    );
  }

  const actions = (alert.recommended_actions ?? []).map(parseAction);
  // The first IMMEDIATE action is the dominant one (the playbook orders Immediate first, but stored /
  // backend-supplied lists are not guaranteed to be sorted).
  const primaryIndex = actions.findIndex(a => a.priority === 'IMMEDIATE');
  const primary = primaryIndex >= 0 ? actions[primaryIndex] : null;
  const remaining = primary ? actions.filter((_, i) => i !== primaryIndex) : actions;
  const assets = alert.affected_assets ?? [];
  const hasSourceIp = Boolean(alert.source_ip);

  // The primary block's button advances the real workflow when there is a next step; otherwise it copies the action.
  const primaryButton = alert.status === 'OPEN'
    ? { label: 'Acknowledge alert', icon: <CheckmarkCircle02 size={15} aria-hidden="true" />, run: () => onAcknowledge(alert.id) }
    : alert.status === 'ACKNOWLEDGED'
      ? { label: 'Start investigation (in progress)', icon: <Play size={15} aria-hidden="true" />, run: () => onUpdateStatus(alert.id, 'IN_PROGRESS') }
      : null;

  const activityHref = alert.activity_id
    ? `${alert.activity_id.startsWith('HACT') ? '/historical-pcap' : '/live-monitoring'}?focus=${encodeURIComponent(alert.activity_id)}`
    : null;

  // Only one primary button at a time: while the dominant IMMEDIATE block is shown, its button is the
  // primary one and every footer button stays secondary.
  const footerPrimary = primary ? '' : ' at-btn--primary';
  const tone = severityTone(alert.severity);
  const severityPill = `at-pill--${alert.severity.toLowerCase()}`;

  return (
    <div className="at-det">
      <div className="at-det__scroll">
        {/* Header */}
        <div className="at-det__head">
          <div className="at-det__pills">
            <SeverityPill severity={alert.severity} />
            <StatusPill status={alert.status} />
            {alert.simulation && <span className="at-pill at-pill--neutral">Simulation</span>}
            <span className="at-det__id">{alert.id}</span>
          </div>
          <h2 className="at-det__title">{alert.title}</h2>
          {alert.description && <p className="at-det__desc">{alert.description}</p>}
          <div className="at-det__meta">
            <strong style={{ color: toneColor(tone) }}>{alert.confidence}% confidence</strong> · {alert.event_count.toLocaleString()} events · last seen {formatTime(alert.last_seen)}
          </div>
        </div>

        {/* (a) Primary IMMEDIATE action — dominant */}
        {primary && (
          <section className="at-primary" aria-label="Primary immediate action" style={{ '--alert-tone': toneColor(tone), '--alert-tint': toneTint(tone) } as React.CSSProperties}>
            <div className="at-primary__top">
              <span className={`at-pill ${severityPill}`}>Immediate</span>
              <span className="at-primary__kicker">Do this first</span>
            </div>
            <p className="at-primary__action">{primary.action}</p>
            {primary.rationale && <p className="at-primary__why">{primary.rationale}</p>}
            <div className="at-primary__buttons">
              {primaryButton ? (
                <>
                  <AnimateIcon animateOnHover asChild>
                    <button type="button" className="at-btn at-btn--primary" onClick={primaryButton.run}>
                      {primaryButton.icon} {primaryButton.label}
                    </button>
                  </AnimateIcon>
                  <AnimateIcon animateOnHover asChild>
                    <button type="button" className="at-btn" onClick={() => copyAction(primary)} title="Copy this action to the clipboard">
                      <Copy01 size={14} aria-hidden="true" /> Copy
                    </button>
                  </AnimateIcon>
                </>
              ) : (
                <AnimateIcon animateOnHover asChild>
                  <button type="button" className="at-btn at-btn--primary" onClick={() => copyAction(primary)}>
                    <Copy01 size={15} aria-hidden="true" /> Copy action
                  </button>
                </AnimateIcon>
              )}
            </div>
          </section>
        )}

        {/* (b) Affected assets */}
        <section>
          <h3 className="at-section-title">
            Affected assets {assets.length > 0 && <span className="at-section-title__count">{assets.length}</span>}
          </h3>
          {assets.length > 0 ? (
            <div className="at-assets">
              {assets.map((line, i) => {
                const { host, role, impact } = parseAsset(line);
                return (
                  <div key={`${i}-${line}`} className="at-asset">
                    <div className="at-asset__line">
                      <span className="at-asset__ip">{host}</span>
                      {role && <span className="at-pill at-pill--neutral">{role}</span>}
                    </div>
                    {impact && <div className="at-asset__impact">{impact}</div>}
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="at-empty">
              No internal asset identified — {alert.destination_ip ? `destination ${alert.destination_ip} is outside the monitored network.` : 'no destination recorded.'}
            </div>
          )}
        </section>

        {/* (c) Remaining recommended actions */}
        {remaining.length > 0 && (
          <section>
            <h3 className="at-section-title">
              {primary ? 'Further actions' : 'Recommended actions'} <span className="at-section-title__count">{remaining.length}</span>
            </h3>
            <ol className="at-actions">
              {remaining.map((a, i) => (
                <li key={`${i}-${a.line}`} className={`at-action at-action--${a.priority === 'FOLLOW-UP' ? 'followup' : a.priority.toLowerCase()}`}>
                  <span className={`at-pill ${a.priority === 'IMMEDIATE' ? severityPill : PRIORITY_PILL[a.priority]}`}>{a.priority}</span>
                  <span className="at-action__text">
                    {a.action}
                    {a.rationale && <span className="at-action__why">{a.rationale}</span>}
                  </span>
                </li>
              ))}
            </ol>
          </section>
        )}

        {/* (d) Secondary context — collapsed by default. A status change can add a row (e.g. "Acknowledged"),
            so the group animates its height; it must not be shrunk by the scrolling flex column. */}
        <AutoHeight style={{ flexShrink: 0 }}>
          {alert.explanation && (
            <DetailSection title="Explanation">
              <div className="at-insight">{alert.explanation}</div>
            </DetailSection>
          )}

          <DetailSection title={<>Entity context &amp; timeline</>}>
            <dl className="at-kv">
              <div><dt>Source IP</dt><dd className="at-mono">{alert.source_ip || '-'}</dd></div>
              <div><dt>Destination IP</dt><dd className="at-mono">{alert.destination_ip || '-'}</dd></div>
              <div><dt>Protocol</dt><dd>{alert.protocol || '-'}</dd></div>
              <div><dt>Category</dt><dd>{alert.category.replace(/_/g, ' ')}</dd></div>
              <div><dt>Confidence</dt><dd style={{ color: toneColor(tone) }}>{alert.confidence}%</dd></div>
              <div>
                <dt>Events</dt>
                <dd title={alert.activity_id ? 'Similar packets are grouped into one activity; further packets update this alert instead of creating new ones.' : undefined}>
                  {alert.event_count.toLocaleString()}{alert.activity_id && <span className="at-muted"> → 1 alert</span>}
                </dd>
              </div>
              <div><dt>First seen</dt><dd>{formatTime(alert.first_seen)}</dd></div>
              <div><dt>Last seen</dt><dd>{formatTime(alert.last_seen)}</dd></div>
              <div><dt>Created</dt><dd>{formatTime(alert.created_at)}</dd></div>
              {alert.acknowledged_at && <div><dt>Acknowledged</dt><dd>{formatTime(alert.acknowledged_at)}</dd></div>}
              {alert.assigned_to && <div><dt>Assigned to</dt><dd>{alert.assigned_to}</dd></div>}
              {alert.activity_id && <div><dt>Grouped activity</dt><dd className="at-mono">{alert.activity_id}</dd></div>}
            </dl>
          </DetailSection>

          {((alert.evidence && alert.evidence.length > 0) || (alert.tags && alert.tags.length > 0)) && (
            <DetailSection title={<>Evidence{alert.tags?.length ? ' & tags' : ''}</>}>
              {alert.evidence && alert.evidence.length > 0 && (
                <ul className="at-evidence">
                  {alert.evidence.map((ev, i) => <li key={i}>{ev}</li>)}
                </ul>
              )}
              {alert.tags && alert.tags.length > 0 && (
                <div className="at-tags">
                  {alert.tags.map((tag, i) => <span key={`${i}-${tag}`} className="at-pill at-pill--neutral">{tag}</span>)}
                </div>
              )}
            </DetailSection>
          )}
        </AutoHeight>
      </div>

      {/* (e) Sticky workflow footer */}
      <div className="at-det__footer">
        <div className={`at-det__footer-row${alert.status === 'ACKNOWLEDGED' ? '' : ' at-det__footer-row--single'}`}>
          {alert.status === 'OPEN' && (
            <AnimateIcon animateOnHover asChild>
              <button type="button" className={`at-btn at-btn--block${footerPrimary}`} onClick={() => onAcknowledge(alert.id)}>
                <CheckmarkCircle02 size={15} aria-hidden="true" /> Acknowledge alert
              </button>
            </AnimateIcon>
          )}
          {alert.status === 'ACKNOWLEDGED' && (
            <AnimateIcon animateOnHover asChild>
              <button type="button" className={`at-btn at-btn--block${footerPrimary}`} onClick={() => onUpdateStatus(alert.id, 'IN_PROGRESS')}>
                <Play size={15} aria-hidden="true" /> Mark in progress
              </button>
            </AnimateIcon>
          )}
          {(alert.status === 'IN_PROGRESS' || alert.status === 'ACKNOWLEDGED') && (
            <AnimateIcon animateOnHover asChild>
              <button
                type="button"
                className={`at-btn at-btn--block${alert.status === 'IN_PROGRESS' ? footerPrimary : ''}`}
                onClick={() => onResolve(alert.id)}
              >
                <CheckmarkCircle02 size={15} aria-hidden="true" /> Resolve alert
              </button>
            </AnimateIcon>
          )}
          {alert.status === 'RESOLVED' && (
            <button type="button" className="at-btn at-btn--block" onClick={() => onReopen(alert.id)}>
              <RotateCcw size={15} /> Reopen alert (mark open)
            </button>
          )}
        </div>

        <div className={`at-det__footer-row${activityHref ? '' : ' at-det__footer-row--single'}`}>
          <AnimateIcon animateOnHover asChild>
            <button type="button" className="at-btn at-btn--block" onClick={handleInvestigate} disabled={!hasSourceIp}
              title={hasSourceIp ? `Investigate ${alert.source_ip}` : 'No source IP recorded'}>
              <Search01 size={15} aria-hidden="true" /> Investigate entity
            </button>
          </AnimateIcon>
          {activityHref && (
            <button type="button" className="at-btn at-btn--block" onClick={() => navigate(activityHref)} title={`View grouped activity ${alert.activity_id}`}>
              <Layers size={15} /> View activity
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
