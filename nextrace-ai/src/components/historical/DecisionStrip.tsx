// NEXTRACE AI — Decision Strip: "what should I do right now?" in the first screenful.
// Four facts only: what happened, the one action, who is affected, how far it got. Everything else is a
// click away. Once the strip scrolls out of view a compact bar keeps the narrative and action on screen.

import { useEffect, useRef, useState } from 'react';
import { AutoHeight } from '@animate-ui/react/primitives/effects/auto-height';
import { HoverFacts, HoverInfo } from '@/components/ui/motion/HoverInfo';
import { Pager } from '@/components/ui/motion/Pager';
import { usePaged } from '@/components/ui/motion/usePaged';
import type { GroupedActivity } from '@/lib/activityGrouping';
import { KILL_CHAIN_STAGES, type AffectedAsset, type RecommendedAction, type StageMapEntry } from '@/lib/socPlaybook';
import { Severity, Tech } from './bits';
import { Disclosure } from './Disclosure';
import { PagedList } from './PagedList';
import { ReportButton } from './ReportButton';
import { clock, hostSummary, plural, realHosts } from './format';
import { mostSevere } from './eventActivity';

const PRIORITY_WORD: Record<RecommendedAction['priority'], string> = { Immediate: 'Immediate', Next: 'Next', 'Follow-up': 'Later' };
const MAX_CHIPS = 2;
const ACTIONS_PER_PAGE = 5;
const ASSETS_PER_PAGE = 6;

function target(a: GroupedActivity): string {
  const hosts = realHosts(a.targets);
  if (hosts.length === 1 && a.portCount === 1 && !a.targets.includes('multiple_targets')) return `${hosts[0]}:${a.ports[0]}`;
  return hostSummary(a.targets);
}

export function DecisionStrip({
  lead, leadAction, activities, actions, steps, assets, stages, onInspect, onShowIndicators, onSelectHost,
  onCreateReport, onOpenReport,
}: {
  /** The most severe activity; null when nothing suspicious was found. */
  lead: GroupedActivity | null;
  /** The first recommended action for `lead`, so the narrative and the action describe the same thing. */
  leadAction: RecommendedAction | null;
  activities: GroupedActivity[];
  /** Every action across activities, by priority. */
  actions: RecommendedAction[];
  steps: string[];
  assets: AffectedAsset[];
  stages: StageMapEntry[];
  onInspect: (activityId: string) => void;
  onShowIndicators: () => void;
  onSelectHost: (ip: string) => void;
  onCreateReport: () => string | null;
  onOpenReport: (path: string) => void;
}) {
  const [actionsOpen, setActionsOpen] = useState(false);
  const [allAssets, setAllAssets] = useState(false);
  const [past, setPast] = useState(false);
  const sentinel = useRef<HTMLDivElement>(null);
  const actionPages = usePaged(actions, ACTIONS_PER_PAGE);
  const assetPages = usePaged(assets, ASSETS_PER_PAGE);

  useEffect(() => {
    const el = sentinel.current;
    if (!el) return;
    const observer = new IntersectionObserver(([entry]) =>
      setPast(!entry.isIntersecting && entry.boundingClientRect.top < window.innerHeight / 2));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const action = leadAction?.action ?? null;
  const observed = stages.filter(s => s.status === 'observed').length;
  const more = assets.length - MAX_CHIPS;

  return (
    <>
      <div className="hpa-barhost">
        <div className="hpa-bar" data-on={past} aria-hidden={!past}>
          <div className="hpa-bar-text">
            <div className="hpa-bar-line">
              {lead ? (
                <>
                  <Severity level={lead.severity} />
                  <strong>{lead.label}</strong>
                  <span className="hpa-mono">{hostSummary(lead.sources)} → {target(lead)}</span>
                  <span className="hpa-mono hpa-2">{clock(lead.firstSeen)}</span>
                </>
              ) : <strong>No suspicious activity detected</strong>}
            </div>
            {action && <div className="hpa-bar-action" title={action}><Tech text={action} /></div>}
          </div>
          <ReportButton onCreate={onCreateReport} onOpen={onOpenReport} compact />
        </div>
      </div>

      <section className="hpa-card hpa-strip" data-sev={lead?.severity} data-tour="hist-decision" aria-label="What to do now">
        {/* Holds the foot at the bottom of the strip, while anything opened inside the foot grows downward. */}
        <div className="hpa-lead">
          <div>
            {lead ? (
              <>
                <Severity level={lead.severity} />
                <h2 className="hpa-narrative">
                  {/* Arrows run from the host that initiated the traffic, which is the victim in some categories. */}
                  {lead.label}: <span className="hpa-mono">{hostSummary(lead.sources)}</span> →{' '}
                  <span className="hpa-mono">{target(lead)}</span> at <span className="hpa-mono">{clock(lead.firstSeen)}</span>
                </h2>
                <div className="hpa-meta">
                  <button type="button" className="hpa-link" onClick={() => onInspect(lead.id)}>Inspect this activity</button>
                  <button type="button" className="hpa-link" onClick={onShowIndicators}>View indicators</button>
                </div>
              </>
            ) : (
              <h2 className="hpa-narrative">No suspicious activity was detected in this capture.</h2>
            )}
          </div>

          <div className="hpa-do">
            <div className="hpa-label">{action ? 'Do this now' : 'No containment action needed'}</div>
            {leadAction && (
              <HoverInfo align="start" content={<HoverFacts title="Why this action" hint={leadAction.rationale}
                rows={[['Priority', PRIORITY_WORD[leadAction.priority]], ['Activities', leadAction.activityIds.join(', ')]]} />}>
                <p className="hpa-action">
                  <Tech text={leadAction.action} />
                  <span className="nx-sr-only"> {leadAction.rationale}</span>
                </p>
              </HoverInfo>
            )}
            <div className="hpa-do-row">
              <ReportButton id="generate-historical-report-btn" onCreate={onCreateReport} onOpen={onOpenReport} />
              <span className="hpa-2">Saves a report of this analysis. It does not change the network.</span>
            </div>
            {(actions.length > 1 || (actions.length > 0 && steps.length > 0)) && (
              <Disclosure open={actionsOpen} onOpenChange={setActionsOpen}
                label={`All ${plural(actions.length, 'action')}${steps.length ? ' and follow-up checks' : ''}`}>
                <PagedList {...actionPages} label="Recommended action pages">
                  <ol className="hpa-actions" start={actionPages.first}>
                    {actionPages.pageItems.map(r => (
                      <HoverInfo key={r.action} align="start" content={<HoverFacts title="Why this action" hint={r.rationale}
                        rows={[['Activities', r.activityIds.join(', ')]]} />}>
                        <li>
                          <span className="hpa-priority" data-priority={r.priority}>{PRIORITY_WORD[r.priority]}</span>
                          <span><Tech text={r.action} /><span className="nx-sr-only"> {r.rationale}</span></span>
                        </li>
                      </HoverInfo>
                    ))}
                  </ol>
                </PagedList>
                {steps.length > 0 && (
                  <>
                    <div className="hpa-label">Investigate next</div>
                    <ol className="hpa-steps">
                      {steps.map(s => <li key={s}><Tech text={s} /></li>)}
                    </ol>
                  </>
                )}
              </Disclosure>
            )}
          </div>
        </div>

        <div className="hpa-foot">
          <div>
            <div className="hpa-label">Affected assets</div>
            {assets.length === 0 ? <div className="hpa-2">None observed in this capture</div> : (
              <>
                <div className="hpa-chips">
                  {assets.slice(0, MAX_CHIPS).map(x => (
                    <HoverInfo key={x.ip} content={<HoverFacts title={x.ip} hint={x.impact}
                      rows={[['Role', x.role], ['Severity', <Severity key="sev" level={x.severity} />], ['Activities', x.activityIds.join(', ')]]} />}>
                      <button type="button" className="hpa-chip" aria-label={`${x.ip}: ${x.role}, ${x.impact}`} onClick={() => onSelectHost(x.ip)}>
                        <span className="hpa-mono">{x.ip}</span>
                      </button>
                    </HoverInfo>
                  ))}
                  {/* Role and impact stay reachable even when every asset already has a chip. */}
                  <button type="button" className={more > 0 ? 'hpa-chip' : 'hpa-link hpa-details'} aria-expanded={allAssets}
                    onClick={() => setAllAssets(v => !v)}>
                    {more > 0 ? (allAssets ? 'Show fewer' : `+${more} more`) : (allAssets ? 'Hide details' : 'Impact details')}
                  </button>
                </div>
                <AutoHeight>
                  {allAssets && (
                    <div className="hpa-flow hpa-assets">
                      <ul className="hpa-rows">
                        {assetPages.pageItems.map(x => (
                          <li key={x.ip}>
                            <button type="button" className="hpa-row" onClick={() => onSelectHost(x.ip)}>
                              <span className="hpa-mono">{x.ip}</span>
                              <Severity level={x.severity} />
                              <span className="hpa-2">{x.role}. {x.impact}</span>
                            </button>
                          </li>
                        ))}
                      </ul>
                      {assetPages.pageCount > 1 && (
                        <div className="nx-pager-row">
                          <span className="nx-pager-row__count">{assetPages.first}–{assetPages.last} of {assetPages.total}</span>
                          <Pager page={assetPages.page} pageCount={assetPages.pageCount} onChange={assetPages.setPage} label="Affected asset pages" />
                        </div>
                      )}
                    </div>
                  )}
                </AutoHeight>
              </>
            )}
          </div>

          <div data-tour="stage-map">
            <div className="hpa-label">Attack stage: {observed} of {KILL_CHAIN_STAGES.length} observed</div>
            <ol className="hpa-stages">
              {stages.map(s => {
                const button = (
                  <button type="button" disabled={!s.activityIds.length}
                    onClick={() => {
                      const worst = mostSevere(activities.filter(a => s.activityIds.includes(a.id)));
                      if (worst) onInspect(worst.id);
                    }}
                    title={s.activityIds.length ? undefined : `${s.stage}: not observed`}
                    aria-label={`${s.stage}: ${s.status === 'observed' ? `observed, ${s.summary}` : 'not observed'}`}>
                    <i aria-hidden />
                    <span>{s.stage}</span>
                  </button>
                );
                return (
                  <li key={s.stage} data-observed={s.status === 'observed'} data-sev={s.severity ?? undefined}>
                    {s.activityIds.length ? (
                      <HoverInfo content={<HoverFacts title={s.stage}
                        rows={[
                          ...(s.severity ? [['Highest severity', <Severity key="sev" level={s.severity} />] as [string, React.ReactNode]] : []),
                          ...(s.firstSeen !== null ? [['First seen', clock(s.firstSeen)] as [string, React.ReactNode]] : []),
                          ['Observed', s.summary],
                        ]}
                        hint={s.activityIds.length > 1 ? 'Opens the most severe activity.' : 'Opens the activity.'} />}>
                        {button}
                      </HoverInfo>
                    ) : button}
                  </li>
                );
              })}
            </ol>
          </div>
        </div>
        <div ref={sentinel} className="hpa-sentinel" aria-hidden />
      </section>
    </>
  );
}
