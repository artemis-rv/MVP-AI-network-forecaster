import { useNavigate } from 'react-router-dom';
import { useForecastStore } from '@/store/forecastStore';
import { useLiveStore } from '@/store/liveStore';
import { AnimateIcon } from '@animate-ui/react/icons';
import { ArrowRight01 } from '@/components/animate-ui/icons/hugeicons/arrow-right-01';
import { HoverFacts, HoverInfo } from '@/components/ui/motion/HoverInfo';
import type { Alert, AlertSeverity } from '@/types/alert';
import { ATTACK_STAGES, type ForecastResult } from '@/types/forecast';
import { forecastTone, severityTone, toneColor } from '@/lib/riskTone';
import { isPausedRun } from '@/lib/liveRun';
import { ForecastGauge } from './ForecastGauge';

// Stage order including command-and-control, used when a forecast refers to that stage.
const CHAIN_WITH_C2 = ['Reconnaissance', 'Initial Access', 'Command & Control', 'Lateral Movement', 'Data Exfiltration'];

/** The most urgent unresolved alerts of this run: critical ones, else high ones. */
function urgentAlerts(alerts: Alert[]): { severity: AlertSeverity; count: number } | null {
  for (const severity of ['CRITICAL', 'HIGH'] as const) {
    const count = alerts.filter(a => a.severity === severity && a.status !== 'RESOLVED').length;
    if (count) return { severity, count };
  }
  return null;
}

// The Alerts page is not limited to this run or to unresolved alerts, so the button names only the
// severity and the run's unresolved count sits beside it.
const reviewLabel = (severity: AlertSeverity) => `Review ${severity.toLowerCase()} alerts`;
const unresolvedNote = (count: number) => `${count} unresolved in this run`;

interface CardProps {
  alerts: Alert[];
  onReviewAlerts: (severity: AlertSeverity) => void;
}

// Dashboard summary of the single forecasting implementation (backend engine → forecastStore).
// The full view is the Attack Prediction page; this card links there with the session context.
export function AttackForecast({ alerts, onReviewAlerts }: CardProps) {
  const { currentForecast } = useForecastStore();
  const { session, runId } = useLiveStore();
  const hasForecast = !!currentForecast && currentForecast.current_stage !== 'No Active Session';
  const running = session?.running ?? false;
  const paused = isPausedRun(session);

  if (runId && hasForecast) {
    return <LiveAttackForecast forecast={currentForecast} runId={runId} running={running} paused={paused} alerts={alerts} onReviewAlerts={onReviewAlerts} />;
  }
  return <NoForecast hasRun={!!runId} running={running} paused={paused} alerts={alerts} onReviewAlerts={onReviewAlerts} />;
}

// ─── Live forecast (from backend engine) ──────────────────────────────────────
function LiveAttackForecast({ forecast, runId, running, paused, alerts, onReviewAlerts }: CardProps & { forecast: ForecastResult; runId: string; running: boolean; paused: boolean }) {
  const navigate = useNavigate();
  const { current_stage, predicted_next_stage, confidence, target, time_window, is_benign, provisional, replay } = forecast;
  const urgent = urgentAlerts(alerts);
  // Risk colour only while a live forecast names an attack: a stopped run is neutral and shows no ring.
  const tone = forecastTone(forecast, running);
  const scored = running && !is_benign;
  const openPrediction = () => navigate(`/attack-prediction?session=${encodeURIComponent(runId)}`);
  // The engine caps the next stage at the current one, so equal stages mean the attack is already at
  // the last stage: it has been observed, not predicted.
  const atFinalStage = !is_benign && predicted_next_stage === current_stage;

  const chain: readonly string[] = replay || [current_stage, predicted_next_stage].includes('Command & Control') ? CHAIN_WITH_C2 : ATTACK_STAGES;

  return (
    <section className="sd-card sd-column sd-forecast" aria-label="Attack forecast" style={{ '--forecast-tone': toneColor(tone) } as React.CSSProperties}>
      <div className="sd-card-head">
        <h2 className="sd-section-title">Attack forecast</h2>
        <div style={{ display: 'flex', gap: 6 }}>
          {provisional && <span className="sd-badge" title="Based on the first temporal window, which is still filling">Early estimate</span>}
          <RunBadge running={running} paused={paused} />
        </div>
      </div>

      {is_benign ? (
        // Benign traffic: there is no attack to be confident about, so no score is shown.
        // A capture replay already names a next stage before its first finding, so "no predicted next
        // step" is said only when the forecast has none.
        <div>
          <div className="sd-headline">{predicted_next_stage === current_stage ? 'No attack predicted' : 'No attack detected'}</div>
          <p className="sd-explain">
            Current stage: {current_stage}. {predicted_next_stage === current_stage ? 'There is no predicted next step.' : 'No attack activity detected yet.'}
          </p>
        </div>
      ) : (
        <>
          <div className="sd-forecast-body">
            <div>
              <div className="sd-eyebrow">{atFinalStage
                  ? (running ? 'Current stage (final in the kill chain)' : 'Last stage (final in the kill chain)')
                  : (running ? 'Predicted next stage' : 'Last predicted next stage')}</div>
              <div className="sd-headline">{predicted_next_stage}</div>
              <dl className="sd-facts">
                {!chain.includes(current_stage) && <Fact label="Current stage" value={current_stage} />}
                <Fact label="Likely target" value={target} />
                {!atFinalStage && <Fact label="Time window" value={time_window} />}
                {!scored && <Fact label="Last forecast confidence" value={`${Math.round(confidence * 100)}%`} />}
              </dl>
            </div>
            {scored && <ConfidenceFigure value={confidence * 100} evidence={forecast.supporting_features ?? []} />}
          </div>

          <ol className="sd-chain" aria-label="Kill-chain position">
            {chain.map(stage => {
              const isCurrent = stage === current_stage;
              const isNext = stage === predicted_next_stage;
              return (
                <li key={stage} data-mark={isCurrent ? 'current' : isNext ? 'next' : undefined}>
                  <span>{stage}</span>
                  {(isCurrent || isNext) && (
                    <span className="sd-chain-tag">{isCurrent ? (running ? 'Current' : 'Last') : 'Predicted'}</span>
                  )}
                </li>
              );
            })}
          </ol>
        </>
      )}

      <div className="sd-actions">
        <AnimateIcon animateOnHover asChild>
          <button type="button" className={scored ? 'sd-btn sd-btn-risk' : 'sd-btn'} onClick={openPrediction}>
            {is_benign ? 'View attack prediction' : atFinalStage ? `Review ${current_stage} activity` : `Review predicted ${predicted_next_stage}`}
            <ArrowRight01 size={15} aria-hidden="true" />
          </button>
        </AnimateIcon>
        {urgent && (
          <span className="sd-action-group">
            <button type="button" className="sd-link sd-link-urgent" onClick={() => onReviewAlerts(urgent.severity)}>
              <span className="sd-dot" style={{ '--dot': toneColor(severityTone(urgent.severity)) } as React.CSSProperties} />
              {reviewLabel(urgent.severity)}
            </button>
            <span className="sd-meta sd-num">{unresolvedNote(urgent.count)}</span>
          </span>
        )}
      </div>
    </section>
  );
}

// ─── No forecast (no run, forecast pending, or run ended) ─────────────────
function NoForecast({ hasRun, running, paused, alerts, onReviewAlerts }: CardProps & { hasRun: boolean; running: boolean; paused: boolean }) {
  const navigate = useNavigate();
  const urgent = hasRun ? urgentAlerts(alerts) : null;
  const monitoringLabel = running ? 'Open live monitoring' : paused ? 'Resume live monitoring' : 'Start live monitoring';

  const headline = !hasRun ? 'No forecast yet' : running ? 'Waiting for the forecast' : 'No live forecast';
  const explain = !hasRun
    ? 'Forecasts come from live traffic. Start Live Monitoring and wait for the first temporal window.'
    : running
      ? 'No forecast has arrived yet. It appears after the next temporal window.'
      : paused
        ? `The run is paused.${urgent ? ' Its alerts still need review.' : ' Resume it to forecast again.'}`
        : `The run has stopped.${urgent ? ' Its alerts still need review.' : ' Start a new run to forecast again.'}`;

  return (
    <section className="sd-card sd-column sd-forecast" aria-label="Attack forecast" style={{ '--forecast-tone': toneColor('neutral') } as React.CSSProperties}>
      <div className="sd-card-head">
        <h2 className="sd-section-title">Attack forecast</h2>
        {hasRun && <RunBadge running={running} paused={paused} />}
      </div>

      <div>
        <div className="sd-headline">{headline}</div>
        <p className="sd-explain">{explain}</p>
      </div>

      <div className="sd-actions">
        {urgent && (
          <span className="sd-action-group">
            <AnimateIcon animateOnHover asChild>
              <button type="button" className="sd-btn sd-btn-primary" onClick={() => onReviewAlerts(urgent.severity)}>
                {reviewLabel(urgent.severity)} <ArrowRight01 size={15} aria-hidden="true" />
              </button>
            </AnimateIcon>
            <span className="sd-meta sd-num">{unresolvedNote(urgent.count)}</span>
          </span>
        )}
        <button type="button" className={urgent || running ? 'sd-btn' : 'sd-btn sd-btn-primary'} onClick={() => navigate('/live-monitoring')}>
          {monitoringLabel}
        </button>
        <button type="button" className="sd-link" onClick={() => navigate('/attack-prediction')}>
          View attack prediction
        </button>
      </div>
    </section>
  );
}

// ─── Sub-components ────────────────────────────────────────────────────────────
/** The confidence gauge; hovering or focusing it lists the evidence the engine gave for the forecast. */
function ConfidenceFigure({ value, evidence }: { value: number; evidence: string[] }) {
  const gauge = <ForecastGauge value={value} label="Forecast confidence" />;
  if (evidence.length === 0) return gauge;
  return (
    <HoverInfo side="left" content={
      <HoverFacts title="Behind this forecast" hint={evidence.slice(0, 4).map((e, i) => <div key={i}>{e}</div>)} />
    }>
      <div className="sd-figure" tabIndex={0}>{gauge}</div>
    </HoverInfo>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

function RunBadge({ running, paused }: { running: boolean; paused: boolean }) {
  return (
    <span className="sd-badge">
      <span className="sd-dot" style={{ '--dot': running ? 'var(--sd-ok)' : 'var(--sd-text-secondary)' } as React.CSSProperties} />
      {running ? 'Monitoring' : paused ? 'Run paused' : 'Run stopped'}
    </span>
  );
}
