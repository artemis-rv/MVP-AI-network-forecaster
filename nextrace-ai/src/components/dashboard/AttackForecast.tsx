import { useNavigate } from 'react-router-dom';
import { useForecastStore } from '@/store/forecastStore';
import { useLiveStore } from '@/store/liveStore';
import { ArrowRight } from 'lucide-react';
import type { Alert, AlertSeverity } from '@/types/alert';
import { ATTACK_STAGES, type ForecastResult } from '@/types/forecast';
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

  if (runId && hasForecast) {
    return <LiveAttackForecast forecast={currentForecast} runId={runId} running={running} alerts={alerts} onReviewAlerts={onReviewAlerts} />;
  }
  return <NoForecast hasRun={!!runId} running={running} alerts={alerts} onReviewAlerts={onReviewAlerts} />;
}

// ─── Live forecast (from backend engine) ──────────────────────────────────────
function LiveAttackForecast({ forecast, runId, running, alerts, onReviewAlerts }: CardProps & { forecast: ForecastResult; runId: string; running: boolean }) {
  const navigate = useNavigate();
  const { current_stage, predicted_next_stage, confidence, target, time_window, is_benign, provisional, replay } = forecast;
  const urgent = urgentAlerts(alerts);
  const openPrediction = () => navigate(`/attack-prediction?session=${encodeURIComponent(runId)}`);
  // The engine caps the next stage at the current one, so equal stages mean the attack is already at
  // the last stage: it has been observed, not predicted.
  const atFinalStage = !is_benign && predicted_next_stage === current_stage;

  const chain: readonly string[] = replay || [current_stage, predicted_next_stage].includes('Command & Control') ? CHAIN_WITH_C2 : ATTACK_STAGES;

  return (
    <section className="sd-card sd-column sd-forecast" aria-label="Attack forecast">
      <div className="sd-card-head">
        <h2 className="sd-section-title">Attack forecast</h2>
        <div style={{ display: 'flex', gap: 6 }}>
          {provisional && <span className="sd-badge" title="Based on the first temporal window, which is still filling">Early estimate</span>}
          <RunBadge running={running} />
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
              <div className="sd-eyebrow">{atFinalStage ? 'Current stage (final in the kill chain)' : 'Predicted next stage'}</div>
              <div className="sd-headline">{predicted_next_stage}</div>
              <dl className="sd-facts">
                {!chain.includes(current_stage) && <Fact label="Current stage" value={current_stage} />}
                <Fact label="Likely target" value={target} />
                {!atFinalStage && <Fact label="Time window" value={time_window} />}
              </dl>
            </div>
            <ForecastGauge value={confidence * 100} label="Forecast confidence" />
          </div>

          <ol className="sd-chain" aria-label="Kill-chain position">
            {chain.map(stage => {
              const isCurrent = stage === current_stage;
              const isNext = stage === predicted_next_stage;
              return (
                <li key={stage} data-mark={isCurrent ? 'current' : isNext ? 'next' : undefined}>
                  <span>{stage}</span>
                  {(isCurrent || isNext) && (
                    <span className="sd-chain-tag">{isCurrent ? 'Current' : 'Predicted'}</span>
                  )}
                </li>
              );
            })}
          </ol>
        </>
      )}

      <div className="sd-actions">
        <button type="button" className={is_benign ? 'sd-btn' : 'sd-btn sd-btn-primary'} onClick={openPrediction}>
          {is_benign ? 'View attack prediction' : atFinalStage ? `Review ${current_stage} activity` : `Review predicted ${predicted_next_stage}`}
          <ArrowRight size={15} aria-hidden="true" />
        </button>
        {urgent && (
          <span className="sd-action-group">
            <button type="button" className="sd-link sd-link-urgent" onClick={() => onReviewAlerts(urgent.severity)}>
              <span className="sd-dot" style={{ '--dot': `var(--sd-${urgent.severity.toLowerCase()})` } as React.CSSProperties} />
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
function NoForecast({ hasRun, running, alerts, onReviewAlerts }: CardProps & { hasRun: boolean; running: boolean }) {
  const navigate = useNavigate();
  const urgent = hasRun ? urgentAlerts(alerts) : null;
  const monitoringLabel = running ? 'Open live monitoring' : 'Start live monitoring';

  const headline = !hasRun ? 'No forecast yet' : running ? 'Waiting for the forecast' : 'No live forecast';
  const explain = !hasRun
    ? 'Forecasts come from live traffic. Start Live Monitoring and wait for the first temporal window.'
    : running
      ? 'No forecast has arrived yet. It appears after the next temporal window.'
      : `The run has stopped.${urgent ? ' Its alerts still need review.' : ' Start a new run to forecast again.'}`;

  return (
    <section className="sd-card sd-column sd-forecast" aria-label="Attack forecast">
      <div className="sd-card-head">
        <h2 className="sd-section-title">Attack forecast</h2>
        {hasRun && <RunBadge running={running} />}
      </div>

      <div>
        <div className="sd-headline">{headline}</div>
        <p className="sd-explain">{explain}</p>
      </div>

      <div className="sd-actions">
        {urgent && (
          <span className="sd-action-group">
            <button type="button" className="sd-btn sd-btn-primary" onClick={() => onReviewAlerts(urgent.severity)}>
              {reviewLabel(urgent.severity)} <ArrowRight size={15} aria-hidden="true" />
            </button>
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
function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

function RunBadge({ running }: { running: boolean }) {
  return (
    <span className="sd-badge">
      <span className="sd-dot" style={{ '--dot': running ? 'var(--sd-low)' : 'var(--sd-text-secondary)' } as React.CSSProperties} />
      {running ? 'Monitoring' : 'Run stopped'}
    </span>
  );
}
