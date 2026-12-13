import { useState } from 'react';
import type { ReactNode } from 'react';
import { ShieldCheck, TriangleAlert } from 'lucide-react';
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, LabelList } from 'recharts';
import '@fontsource/jetbrains-mono/latin-400.css';
import '@fontsource/jetbrains-mono/latin-700.css';
import { Root as Collapsible, CollapsibleTrigger, CollapsibleContent } from '@animate-ui/react/primitives/radix-ui/collapsible';
import { AnimateIcon } from '@animate-ui/react/icons';
import { ArrowDown01 } from '@/components/animate-ui/icons/hugeicons/arrow-down-01';
import './modelBenchmark.css';
import {
  BASELINE, CHANCE_PR_AUC, DATASET, LABEL_ORACLE_F5_PR_AUC, LEAKAGE_CHECKS_PASSED, MODELS, MODEL_ORDER, PLANNED, RECENCY_RULE_F10,
  RESULTS, SELECTED, SPLIT_NOTE, TASKS,
  type ModelKey, type ResultRow, type Split, type TaskKey,
} from '@/data/benchmarkData';

const TASK_KEYS: TaskKey[] = ['f5', 'f10'];
const SELECTED_NAME = MODELS[SELECTED].label;

/** Gap below which two scores count as level: one seed per model, so smaller differences are not established. */
const LEVEL = 0.01;

const METRICS = [
  { key: 'accuracy', label: 'Accuracy', lowerIsBetter: false },
  { key: 'precision', label: 'Precision', lowerIsBetter: false },
  { key: 'recall', label: 'Recall', lowerIsBetter: false },
  { key: 'f1', label: 'F1', lowerIsBetter: false },
  { key: 'fpr', label: 'FPR', lowerIsBetter: true },
] as const;

const QUESTION: Record<TaskKey, string> = {
  f5: 'Is any of the next 5 flows an attack?',
  f10: 'Does any attack flow end in the next 10 seconds?',
};

const f3 = (v: number) => v.toFixed(3);
const pct = (v: number) => `${v.toFixed(1)}%`;
const num = (v: ReactNode) => <span className="mb-mono">{v}</span>;
/** Sets the numbers inside a plain string in mono, leaving names such as F1 alone. */
const monoNumbers = (text: string): ReactNode[] =>
  text.split(/((?<![A-Za-z\d])\d+(?:[.,-]\d+)*%?)/).map((part, i) => (i % 2 ? <span key={i} className="mb-mono">{part}</span> : part));

const testRows = (task: TaskKey) => RESULTS[task].filter((r) => r.split === 'Test');
const selectedTest = (task: TaskKey) => testRows(task).find((r) => r.modelKey === SELECTED)!;

/** Where the selected model stands on a ranking metric, against the best of the other three. */
function standing(task: TaskKey, metric: 'prAuc' | 'rocAuc'): ReactNode {
  const value = selectedTest(task)[metric];
  const other = testRows(task).filter((r) => r.modelKey !== SELECTED).reduce((a, b) => (b[metric] > a[metric] ? b : a));
  const name = MODELS[other.modelKey].label;
  const gap = value - other[metric];
  const score = num(f3(other[metric]));
  if (Math.abs(gap) < LEVEL) return <>Level. {name} {score} is slightly {gap > 0 ? 'lower' : 'higher'}.</>;
  return gap > 0 ? <>Highest of the four. Next: {name} {score}.</> : <>{name} is higher: {score}.</>;
}

function ModelBadge({ k }: { k: ModelKey }) {
  if (k === SELECTED) return <span className="mb-badge mb-badge-selected">Selected</span>;
  if (k === BASELINE) return <span className="mb-badge">Baseline</span>;
  return null;
}

/** Trigger shared by the page's collapsible blocks. */
function DisclosureTrigger({ children }: { children: ReactNode }) {
  return (
    <AnimateIcon animateOnHover asChild>
      <CollapsibleTrigger type="button" className="mb-disclosure">
        {children}
        <span className="mb-chevron"><ArrowDown01 size={16} aria-hidden="true" /></span>
      </CollapsibleTrigger>
    </AnimateIcon>
  );
}

function WinnerBanner() {
  return (
    <section className="mb-card mb-winner" data-testid="winner-banner" aria-labelledby="mb-winner-title">
      <h2 id="mb-winner-title">
        Selected model: {SELECTED_NAME}
        <ModelBadge k={SELECTED} />
      </h2>
      <p className="mb-lead">Chosen for the best test ranking on next 5 flows. On next 10 seconds it only matches the Simple LSTM.</p>

      <div className="mb-winner-targets">
        {TASK_KEYS.map((task) => {
          const row = selectedTest(task);
          return (
            <div key={task} className="mb-winner-target" data-testid={`winner-${task}`}>
              <h3>{TASKS[task].title} · unseen Bot test</h3>
              <div className="mb-pair">
                <div>
                  <span className="mb-metric-name">PR-AUC</span>
                  <span className="mb-big mb-mono">{f3(row.prAuc)}</span>
                  <p className="mb-compare">Chance level {num(f3(CHANCE_PR_AUC[task].Test))}</p>
                  <p className="mb-compare">{standing(task, 'prAuc')}</p>
                </div>
                <div>
                  <span className="mb-metric-name">ROC-AUC</span>
                  <span className="mb-big mb-mono">{f3(row.rocAuc)}</span>
                  <p className="mb-compare">Chance level {num('0.500')}</p>
                  <p className="mb-compare">{standing(task, 'rocAuc')}</p>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      <div className="mb-verdict" data-testid="leakage-verdict">
        <div>
          <ShieldCheck size={17} aria-hidden />
          <span>
            <b>Data, thresholds and checkpoints: leakage-safe.</b> Capture days are split in time order. Preprocessing is
            fitted on training days only. {num(LEAKAGE_CHECKS_PASSED)} of {num(LEAKAGE_CHECKS_PASSED)} automated data checks passed.
            All four models use the same data, split and training settings; one seed, no hyperparameter search.
          </span>
        </div>
        <div className="mb-verdict-caveat">
          <TriangleAlert size={17} aria-hidden />
          <span>
            <b>Model choice: not blind to the test day.</b> No selection rule was recorded in advance. {SELECTED_NAME} was
            picked with test scores in view.
          </span>
        </div>
      </div>
    </section>
  );
}

function TargetCard({ task }: { task: TaskKey }) {
  const t = TASKS[task];
  const row = selectedTest(task);
  const chance = CHANCE_PR_AUC[task].Test;
  return (
    <div className="mb-card" data-testid={`section-${task}`}>
      <h2>{t.title}</h2>
      <p className="mb-lead">{monoNumbers(QUESTION[task])}</p>
      <dl className="mb-facts">
        <div>
          <dt>Positive rate, test</dt>
          <dd className="mb-mono">{t.positive.test}<small>train {t.positive.train}</small></dd>
        </div>
        <div>
          <dt>PR-AUC</dt>
          <dd className="mb-mono">{f3(row.prAuc)}<small>chance {f3(chance)}</small></dd>
        </div>
        <div>
          <dt>ROC-AUC</dt>
          <dd className="mb-mono">{f3(row.rocAuc)}<small>chance 0.500</small></dd>
        </div>
      </dl>
      <p className="mb-muted">Selected model: <b>{SELECTED_NAME}</b></p>
      <p className="mb-muted">
        {task === 'f5' ? (
          <>PR-AUC is {num(f3(row.prAuc - chance))} above chance. Five flows span a median of only {num('59 ms')}.</>
        ) : (
          <>Most windows are positive, so chance is high. PR-AUC is {num(f3(row.prAuc - chance))} above it.</>
        )}
      </p>
    </div>
  );
}

function Caveats() {
  const rule = RECENCY_RULE_F10.Test;
  return (
    <section className="mb-card" data-testid="benchmark-caveats">
      <h2>Read before comparing</h2>
      <div className="mb-caveats">
        <div>
          <h3>Thresholds</h3>
          <p>
            Computed from validation data only, never from test scores. Next 10 s uses a second rule, added after the planned
            F1 rule alerted on almost everything on validation.
          </p>
        </div>
        <div>
          <h3>No early warning</h3>
          <p>Neither target shows evidence of a warning before an attack starts. Almost all correct alerts come while an attack is under way.</p>
        </div>
        <div>
          <h3>A simple rule comes close</h3>
          <p>
            Next 10 s: time since the existing detector last alerted scores PR-AUC {num(f3(rule.prAuc))} (chance{' '}
            {num(f3(CHANCE_PR_AUC.f10.Test))}) and ROC-AUC {num(f3(rule.rocAuc))} on test. It needs no training on this target.
            It reuses the existing trained current-flow detector and remembers beyond the {num(50)}-flow input. On validation
            it beats all four models.
          </p>
        </div>
        <div>
          <h3>Narrow evidence</h3>
          <p>One test day, one unseen attack class, one seed per model. Small gaps between models are not established.</p>
        </div>
      </div>
    </section>
  );
}

function TaskToggle({ value, onChange, idPrefix, label }: {
  value: TaskKey; onChange: (t: TaskKey) => void; idPrefix: string; label: string;
}) {
  return (
    <div className="mb-toggle" role="group" aria-label={label}>
      {TASK_KEYS.map((k) => (
        <button key={k} type="button" aria-pressed={value === k} data-testid={`${idPrefix}-${k}`} onClick={() => onChange(k)}>
          {TASKS[k].short}
        </button>
      ))}
    </div>
  );
}

function chartData(rows: ResultRow[]) {
  return METRICS.map((m) => ({ metric: m.label, ...Object.fromEntries(rows.map((r) => [r.modelKey, r[m.key]])) }));
}

function SplitChart({ task, split }: { task: TaskKey; split: Split }) {
  const rows = RESULTS[task].filter((r) => r.split === split);
  const leaders = METRICS.map((m) => {
    const best = rows.reduce((a, b) => ((m.lowerIsBetter ? b[m.key] < a[m.key] : b[m.key] > a[m.key]) ? b : a));
    return { key: m.key, label: m.lowerIsBetter ? `${m.label} (lowest)` : m.label, model: best.modelKey, value: best[m.key] };
  });
  const wins = leaders.filter((l) => l.model === SELECTED).length;
  // Five axis labels do not fit side by side in a narrow panel, so they are angled there.
  const [narrow, setNarrow] = useState(false);

  return (
    <div style={{ minWidth: 0 }} data-testid={`chart-${task}-${split.toLowerCase()}`}>
      <h3>{monoNumbers(SPLIT_NOTE[split])}</h3>
      <div style={{ width: '100%', height: 260 }}>
        <ResponsiveContainer onResize={(width) => setNarrow(width < 340)}>
          <BarChart data={chartData(rows)} margin={{ top: 20, right: 8, left: -12, bottom: 0 }} barCategoryGap="16%" barGap={2}>
            <CartesianGrid stroke="var(--border-subtle)" vertical={false} />
            <XAxis dataKey="metric" interval={0} {...(narrow ? { angle: -40, textAnchor: 'end' as const, height: 56 } : {})} tick={{ fontSize: 11.5, fill: 'var(--text-muted)' }} axisLine={{ stroke: 'var(--border-default)' }} tickLine={false} />
            {/* Fixed 0-100% scale on every panel so bar heights are directly comparable. */}
            <YAxis
              domain={[0, 100]}
              ticks={[0, 25, 50, 75, 100]}
              tickFormatter={(v) => `${v}%`}
              tick={{ fontSize: 10, fill: 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}
              axisLine={false}
              tickLine={false}
            />
            <Tooltip
              cursor={{ fill: 'var(--bg-card-hover)' }}
              contentStyle={{ background: 'var(--bg-card)', border: '1px solid var(--border-default)', borderRadius: 8, fontSize: 11.5 }}
              labelStyle={{ color: 'var(--text-primary)', fontWeight: 700 }}
              itemStyle={{ color: 'var(--text-secondary)', fontFamily: 'var(--font-mono)' }}
              formatter={(value, name) => [pct(Number(value)), name]}
            />
            {MODEL_ORDER.map((k) => (
              <Bar
                key={k}
                dataKey={k}
                name={MODELS[k].label}
                fill={`var(--mb-${k}-fill)`}
                stroke={`var(--mb-${k}-stroke)`}
                strokeWidth={1.5}
                strokeDasharray={k === 'tf' ? '4 2' : undefined}
                radius={[4, 4, 0, 0]}
                maxBarSize={22}
              >
                {/* Only the selected model is labelled. Other values are in the tooltip and the full tables. */}
                {k === SELECTED && (
                  <LabelList
                    dataKey={k}
                    position="top"
                    formatter={(v) => `${Number(v).toFixed(0)}`}
                    style={{ fontSize: 10.5, fontWeight: 700, fill: 'var(--mb-accent)', fontFamily: 'var(--font-mono)' }}
                  />
                )}
              </Bar>
            ))}
          </BarChart>
        </ResponsiveContainer>
      </div>
      <p className="mb-muted">{SELECTED_NAME} is best on {num(wins)} of {num(METRICS.length)} here. Best per metric:</p>
      <div className="mb-best">
        {leaders.map((l) => (
          <span key={l.key} className={l.model === SELECTED ? 'mb-best-selected' : undefined}>
            {l.label}: {MODELS[l.model].label} {num(pct(l.value))}
          </span>
        ))}
      </div>
    </div>
  );
}

function MetricComparison() {
  const [task, setTask] = useState<TaskKey>('f5');
  return (
    <section className="mb-card" data-testid="metric-comparison">
      <div className="mb-row">
        <div>
          <h2>Metric comparison</h2>
          <p className="mb-muted">
            At each model's threshold ({TASKS[task].thresholdRule}). For FPR, lower is better. Rank models on PR-AUC and ROC-AUC.
          </p>
        </div>
        <TaskToggle value={task} onChange={setTask} idPrefix="chart-tab" label="Target shown in the charts" />
      </div>
      <div className="mb-legend">
        {MODEL_ORDER.map((k) => (
          <span key={k}>
            <i className={`mb-swatch mb-swatch-${k}`} style={{ background: `var(--mb-${k}-fill)`, borderColor: `var(--mb-${k}-stroke)` }} />
            {MODELS[k].label}
            {k === SELECTED && <ModelBadge k={k} />}
          </span>
        ))}
      </div>
      <div className="mb-charts">
        <SplitChart task={task} split="Test" />
        <SplitChart task={task} split="Validation" />
      </div>
    </section>
  );
}

function ResultsTable({ task }: { task: TaskKey }) {
  const rows = RESULTS[task];
  return (
    <div className="mb-scroll">
      <table className="mb-table" data-testid={`benchmark-table-${task}`}>
        <thead>
          <tr>
            <th colSpan={2} />
            <th className="mb-group" colSpan={2}>Threshold-free</th>
            <th className="mb-group" colSpan={6}>At the validation-selected threshold</th>
          </tr>
          <tr>
            <th className="mb-left">Split</th>
            <th className="mb-left">Model</th>
            <th>PR-AUC</th>
            <th>ROC-AUC</th>
            <th>Threshold</th>
            {METRICS.map((m) => <th key={m.key}>{m.label}</th>)}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => {
            const firstOfSplit = i === 0 || rows[i - 1].split !== r.split;
            const classes = [firstOfSplit && i > 0 ? 'mb-split-start' : '', r.modelKey === SELECTED ? 'mb-selected-row' : ''].join(' ').trim();
            return (
              <tr key={`${r.split}-${r.modelKey}`} className={classes || undefined}>
                <td className="mb-left">{firstOfSplit ? monoNumbers(SPLIT_NOTE[r.split]) : ''}</td>
                <td className="mb-left">
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                    {MODELS[r.modelKey].label}
                    <ModelBadge k={r.modelKey} />
                  </span>
                </td>
                <td className="mb-mono">{f3(r.prAuc)}<small>chance {f3(CHANCE_PR_AUC[task][r.split])}</small></td>
                <td className="mb-mono">{f3(r.rocAuc)}</td>
                <td className="mb-mono">{f3(r.threshold)}</td>
                {METRICS.map((m) => <td key={m.key} className="mb-mono">{pct(r[m.key])}</td>)}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function FullResults() {
  const [task, setTask] = useState<TaskKey>('f5');
  const t = TASKS[task];
  const windows = [
    ['Train windows', t.windows.train, t.positive.train],
    ['Validation windows', t.windows.val, t.positive.val],
    ['Test windows', t.windows.test, t.positive.test],
  ];
  return (
    <section className="mb-card">
      <Collapsible data-testid="full-results">
        <h2 className="mb-disclosure-head">
          <DisclosureTrigger>
            <span>Full numerical results</span>
            <span className="mb-muted">Both targets, all four models, test and validation.</span>
          </DisclosureTrigger>
        </h2>
        <CollapsibleContent>
          <div className="mb-disclosure-body">
            <TaskToggle value={task} onChange={setTask} idPrefix="table-tab" label="Target shown in the table" />
            <div className="mb-chips">
              {windows.map(([name, count, positive]) => (
                <span key={name}>{name}: <b className="mb-mono">{count}</b> · {num(positive)} positive</span>
              ))}
            </div>
            <p className="mb-muted" style={{ marginBottom: 10 }}>Target: {monoNumbers(t.target)}. Threshold rule: {t.thresholdRule}.</p>
            <ResultsTable task={task} />
            <p className="mb-muted" style={{ marginTop: 10 }}>{monoNumbers(t.note)}</p>
          </div>
        </CollapsibleContent>
      </Collapsible>
    </section>
  );
}

const ARCHITECTURE: Record<ModelKey, { summary: string; lines: string[] }> = {
  lr: {
    summary: 'Linear model on the flattened window.',
    lines: ['logit = wᵀx + b', '3,750 numeric + 26,100 one-hot = 29,850 features', 'L2 via weight decay 1e-5'],
  },
  lstm: {
    summary: 'Reads the flows in order. Keeps the last state.',
    lines: ['2-layer LSTM, 128 hidden units, dropout 0.2', 'Final hidden state, then 128, 64, 1', 'Categorical embeddings: 56 dims'],
  },
  attn: {
    summary: 'Same LSTM, plus learned weights over all 50 steps.',
    lines: ['Temporal attention over all 50 outputs', 'Linear(128 to 1) scorer, softmax over time', 'Context vector, then 128, 64, 1'],
  },
  tf: {
    summary: 'Self-attention encoder over the 50 flows.',
    lines: ['2 encoder layers, d_model 128, 4 heads', 'Feed-forward 256, dropout 0.2, GELU', '[CLS] token and learned positions (51)', 'CLS output, then 128, 64, 1'],
  },
};

function ModelCards() {
  return (
    <section data-testid="model-cards">
      <h2>Model architecture</h2>
      <div className="mb-models">
        {MODEL_ORDER.map((k) => {
          const m = MODELS[k];
          return (
            <div key={k} className={`mb-card mb-model${k === SELECTED ? ' mb-model-selected' : ''}`} data-testid={`model-card-${k}`}>
              <div className="mb-model-head">
                <h3>{m.label}</h3>
                <ModelBadge k={k} />
              </div>
              <p className="mb-muted">{monoNumbers(ARCHITECTURE[k].summary)}</p>
              <p className="mb-muted">{num(m.params.toLocaleString('en-US'))} parameters</p>
              <Collapsible className="mb-model-details">
                <DisclosureTrigger>Details and training run</DisclosureTrigger>
                <CollapsibleContent>
                  <ul className="mb-lines mb-disclosure-body mb-mono">
                    {ARCHITECTURE[k].lines.map((line) => <li key={line}>{line}</li>)}
                    <li>Input {m.input}</li>
                    <li>Next 5 flows: best epoch {m.f5.bestEpoch} of {m.f5.epochsRun}, {m.f5.trainMin.toFixed(1)} min</li>
                    <li>Next 10 s: best epoch {m.f10.bestEpoch} of {m.f10.epochsRun}, {m.f10.trainMin.toFixed(1)} min</li>
                  </ul>
                </CollapsibleContent>
              </Collapsible>
            </div>
          );
        })}
      </div>
    </section>
  );
}

function KeyValues({ title, rows }: { title: string; rows: [string, ReactNode][] }) {
  return (
    <div style={{ minWidth: 0 }}>
      <h3>{title}</h3>
      <dl className="mb-kv">
        {rows.map(([k, v]) => (
          <div key={k}><dt>{k}</dt><dd>{v}</dd></div>
        ))}
      </dl>
    </div>
  );
}

function Controls() {
  const rule = RECENCY_RULE_F10.Validation;
  return (
    <section className="mb-card">
      <Collapsible data-testid="experimental-controls">
        <h2 className="mb-disclosure-head">
          <DisclosureTrigger>
            <span>Experimental controls (validity)</span>
            <span className="mb-muted">Training protocol, data and leakage controls, selection.</span>
          </DisclosureTrigger>
        </h2>
        <CollapsibleContent>
          <div className="mb-disclosure-body">
            <div className="mb-grid">
              <div data-testid="training-protocol">
                <KeyValues title="Training protocol (same for all models)" rows={[
                  ['Optimizer', num('Adam, lr 1e-3, weight decay 1e-5')],
                  ['Batch size / seed', num('2048 / 42')],
                  ['Loss', 'BCE with logits, no class weighting'],
                  ['Epoch sampling', monoNumbers('all positives + seeded 25% of negatives')],
                  ['Windows per epoch', num('6,128,327 (5 flows) · 8,769,158 (10 s)')],
                  ['Epochs', num('max 8, patience 3')],
                  ['Checkpoint', 'best validation PR-AUC'],
                  ['Input', monoNumbers('50 latest flows, 75 numeric + 6 categorical each')],
                ]} />
              </div>
              <div data-testid="data-integrity">
                <KeyValues title="Data and leakage controls" rows={[
                  ['Dataset', num(DATASET)],
                  ['Train', num('02-14 to 02-28 (8 sessions)')],
                  ['Validation', num('03-01 · Infilteration')],
                  ['Test', num('03-02 · Bot, absent from training')],
                  ['Ordering', 'flow end time, fixed tie-break'],
                  ['Scaler and encoders', 'fitted on training sessions only'],
                  ['Host-history features', 'past flows only'],
                  ['Model inputs', 'no labels, raw IPs or absolute timestamps'],
                  ['Windows and horizons', 'never cross a session or split'],
                  ['Incomplete horizons', 'excluded, never labelled 0'],
                  ['Test labels', 'not used for thresholds or checkpoints'],
                ]} />
              </div>
              <div data-testid="selection-controls">
                <KeyValues title="Model selection and open gaps" rows={[
                  ['Selection rule', 'none recorded in advance'],
                  ['Test scores seen when choosing', 'yes'],
                  ['Validation PR-AUC, next 5 flows', `also ranks ${SELECTED_NAME} first`],
                  ['Validation PR-AUC, next 10 s', 'ranks the Transformer first'],
                  ['Simple rule on validation, next 10 s', <>above all four: PR-AUC {num(f3(rule.prAuc))} (chance {num(f3(CHANCE_PR_AUC.f10.Validation))}), ROC-AUC {num(f3(rule.rocAuc))}</>],
                  ['F1 threshold, next 10 s', 'alerts on nearly every window; not shown'],
                  ['Label oracle, next 5 flows (not deployable)', <>PR-AUC {num(f3(LABEL_ORACLE_F5_PR_AUC))} (chance {num(f3(CHANCE_PR_AUC.f5.Test))}), above all four on test</>],
                  ['Validation day', 'one attack class'],
                  ['Repeated seeds', 'not run'],
                ]} />
              </div>
            </div>
          </div>
        </CollapsibleContent>
      </Collapsible>
    </section>
  );
}

const CURRENT_STAGES = [
  'NF-CICIDS2018-v3 data', 'Leakage-safe preprocessing', 'Session split', 'Host-history features',
  'Next-5-flow and next-10-second targets', 'Four-model benchmark',
];

function PipelineStatus() {
  return (
    <section className="mb-card" data-testid="pipeline-status">
      <h2>Pipeline status</h2>
      <div className="mb-pipeline">
        <strong>Current Model Pipeline: implemented</strong>
        {CURRENT_STAGES.map((s) => <span key={s} className="mb-stage">{s}</span>)}
      </div>
      <div className="mb-pipeline">
        <strong>Planned Research Pipeline: no results yet</strong>
        {PLANNED.map((s) => <span key={s} className="mb-stage mb-stage-planned">{s}</span>)}
      </div>
    </section>
  );
}

export function ModelBenchmarkPage() {
  return (
    <div className="mb">
      <header>
        <h1>Model Benchmark</h1>
        <p className="mb-lead">
          Four models read the last {num(50)} network flows and predict whether attack traffic comes next, tested on a later
          day ({num(2)} March {num(2018)}, Bot attacks) that training never saw.
        </p>
      </header>
      <WinnerBanner />
      <div className="mb-grid" data-testid="benchmark-setup">
        {TASK_KEYS.map((task) => <TargetCard key={task} task={task} />)}
      </div>
      <Caveats />
      <MetricComparison />
      <FullResults />
      <ModelCards />
      <Controls />
      <PipelineStatus />
    </div>
  );
}
