// NEXTRACE AI -- Model Benchmark figures, shared by the Model Benchmark page and the Investigation Assistant
// so both always quote the same numbers.
//
// Measured NF-CICIDS2018-v3 results. Values are fixed; do not recompute or round differently.
// Next 5 flows:   backend/ml/models/cicids2018/*_next5_v1 (threshold = argmax validation F1).
// Next 10 seconds: experiments/next10s_forecasting_v1 (threshold = argmax validation recall - FPR, "Youden";
//                  the F1 rule alerts on ~100% of windows at 82% validation prevalence).
// Percentages are stored to 3 decimals; ROC-AUC and PR-AUC to 6. Every threshold is chosen on validation; test is evaluated once.
export type ModelKey = 'lr' | 'lstm' | 'attn' | 'tf';
export type Split = 'Test' | 'Validation';
export type TaskKey = 'f5' | 'f10';

export interface ResultRow {
  split: Split;
  modelKey: ModelKey;
  threshold: number;
  accuracy: number;
  precision: number;
  recall: number;
  f1: number;
  fpr: number;
  rocAuc: number;
  prAuc: number;
}

export interface ModelInfo {
  label: string;
  color: string;
  input: string;
  params: number;
  f5: { bestEpoch: number; epochsRun: number; trainMin: number };
  f10: { bestEpoch: number; epochsRun: number; trainMin: number };
}

export const MODELS: Record<ModelKey, ModelInfo> = {
  lr: { label: 'Logistic Regression', color: '#94a3b8', input: '29,850 flat', params: 29851, f5: { bestEpoch: 1, epochsRun: 4, trainMin: 2.9 }, f10: { bestEpoch: 1, epochsRun: 4, trainMin: 4.1 } },
  lstm: { label: 'Simple LSTM', color: '#0ea5e9', input: '50 × 131', params: 280913, f5: { bestEpoch: 2, epochsRun: 5, trainMin: 35.6 }, f10: { bestEpoch: 4, epochsRun: 7, trainMin: 65.6 } },
  attn: { label: 'LSTM + Attention', color: '#6366f1', input: '50 × 131', params: 281042, f5: { bestEpoch: 7, epochsRun: 8, trainMin: 58.0 }, f10: { bestEpoch: 1, epochsRun: 4, trainMin: 38.6 } },
  tf: { label: 'Transformer', color: '#f59e0b', input: '50 × 131', params: 303697, f5: { bestEpoch: 4, epochsRun: 7, trainMin: 74.8 }, f10: { bestEpoch: 4, epochsRun: 7, trainMin: 107.3 } },
};
export const MODEL_ORDER: ModelKey[] = ['lr', 'lstm', 'attn', 'tf'];
export const BASELINE: ModelKey = 'lr';
export const SELECTED: ModelKey = 'attn';
export const SELECTED_REASON = 'the best next-5-flow ranking and level with the Simple LSTM for next 10 seconds';

export const RESULTS: Record<TaskKey, ResultRow[]> = {
  f5: [
    { split: 'Test', modelKey: 'lr', threshold: 0.153, accuracy: 66.496, precision: 36.109, recall: 21.428, f1: 26.896, fpr: 15.308, rocAuc: 0.546608, prAuc: 0.328897 },
    { split: 'Test', modelKey: 'lstm', threshold: 0.406, accuracy: 71.763, precision: 57.708, recall: 6.837, f1: 12.225, fpr: 2.023, rocAuc: 0.546136, prAuc: 0.344246 },
    { split: 'Test', modelKey: 'attn', threshold: 0.450, accuracy: 71.457, precision: 51.631, recall: 12.055, f1: 19.546, fpr: 4.560, rocAuc: 0.621515, prAuc: 0.389925 },
    { split: 'Test', modelKey: 'tf', threshold: 0.268, accuracy: 68.902, precision: 29.265, recall: 5.732, f1: 9.586, fpr: 5.593, rocAuc: 0.53627, prAuc: 0.298878 },
    { split: 'Validation', modelKey: 'lr', threshold: 0.153, accuracy: 78.366, precision: 17.600, recall: 37.717, f1: 24.000, fpr: 17.586, rocAuc: 0.659137, prAuc: 0.176299 },
    { split: 'Validation', modelKey: 'lstm', threshold: 0.406, accuracy: 88.525, precision: 33.702, recall: 27.603, f1: 30.349, fpr: 5.408, rocAuc: 0.664363, prAuc: 0.289156 },
    { split: 'Validation', modelKey: 'attn', threshold: 0.450, accuracy: 89.879, precision: 40.755, recall: 25.889, f1: 31.664, fpr: 3.748, rocAuc: 0.696659, prAuc: 0.309596 },
    { split: 'Validation', modelKey: 'tf', threshold: 0.268, accuracy: 86.511, precision: 28.271, recall: 31.836, f1: 29.948, fpr: 8.044, rocAuc: 0.701431, prAuc: 0.300876 },
  ],
  f10: [
    { split: 'Test', modelKey: 'lr', threshold: 0.736, accuracy: 62.945, precision: 88.980, recall: 59.962, f1: 71.644, fpr: 26.436, rocAuc: 0.737439, prAuc: 0.890083 },
    { split: 'Test', modelKey: 'lstm', threshold: 0.799, accuracy: 73.057, precision: 90.055, recall: 73.619, f1: 81.012, fpr: 28.943, rocAuc: 0.804154, prAuc: 0.941351 },
    { split: 'Test', modelKey: 'attn', threshold: 0.680, accuracy: 73.865, precision: 90.500, recall: 74.326, f1: 81.620, fpr: 27.777, rocAuc: 0.806459, prAuc: 0.935241 },
    { split: 'Test', modelKey: 'tf', threshold: 0.964, accuracy: 41.012, precision: 83.282, recall: 30.581, f1: 44.736, fpr: 21.855, rocAuc: 0.592339, prAuc: 0.838498 },
    { split: 'Validation', modelKey: 'lr', threshold: 0.736, accuracy: 52.089, precision: 87.568, recall: 48.780, f1: 62.657, fpr: 32.421, rocAuc: 0.620022, prAuc: 0.885424 },
    { split: 'Validation', modelKey: 'lstm', threshold: 0.799, accuracy: 48.753, precision: 87.759, recall: 43.933, f1: 58.554, fpr: 28.687, rocAuc: 0.610477, prAuc: 0.887187 },
    { split: 'Validation', modelKey: 'attn', threshold: 0.680, accuracy: 48.863, precision: 88.482, recall: 43.617, f1: 58.431, fpr: 26.581, rocAuc: 0.615091, prAuc: 0.888253 },
    { split: 'Validation', modelKey: 'tf', threshold: 0.964, accuracy: 40.100, precision: 92.635, recall: 29.662, f1: 44.936, fpr: 11.040, rocAuc: 0.611666, prAuc: 0.89185 },
  ],
};

export interface TaskInfo {
  title: string;
  short: string;
  target: string;
  thresholdRule: string;
  windows: { train: string; val: string; test: string };
  positive: { train: string; val: string; test: string };
  note: string;
}

export const TASKS: Record<TaskKey, TaskInfo> = {
  f5: {
    title: 'Next 5 flows',
    short: 'Next 5 flows',
    target: 'y = 1 if any of the 5 flows after the window is an attack',
    thresholdRule: 'argmax validation F1',
    windows: { train: '16,137,599', val: '2,147,083', test: '1,830,307' },
    positive: { train: '17.3%', val: '9.1%', test: '28.8%' },
    note: 'A model that never alerts already reaches 71.2% test accuracy, so accuracy is shown for completeness; compare models on PR-AUC (chance level = positive rate) and ROC-AUC (chance 0.5).',
  },
  f10: {
    title: 'Next 10 seconds',
    short: 'Next 10 s',
    target: 'y = 1 if an attack flow ends within 10 s after the last input flow',
    thresholdRule: 'argmax validation (recall − FPR)',
    windows: { train: '16,137,618', val: '2,147,085', test: '1,830,278' },
    positive: { train: '39.1%', val: '82.4%', test: '78.1%' },
    note: 'Most windows are positive (test 78.1%), so PR-AUC must be read against a chance level of 0.781. The F1 threshold rule alerts on almost every window at this prevalence, so these thresholds maximise recall − FPR on validation instead.',
  },
};

export const SPLIT_NOTE: Record<Split, string> = {
  Test: 'Test · 03-02 · Bot (unseen)',
  Validation: 'Validation · 03-01 · Infilteration',
};

export const DATASET = 'NF-CICIDS2018-v3 · 20,115,529 flows';

/** Future components: not implemented, no results exist for them. */
export const PLANNED = ['World Model', 'GAT', 'Hybrid Model', 'SHAP / Explainability'];

/** No-skill PR-AUC, i.e. the share of positive windows in each split (experiment reports). */
export const CHANCE_PR_AUC: Record<TaskKey, Record<Split, number>> = {
  f5: { Test: 0.2876, Validation: 0.0906 },
  f10: { Test: 0.7807, Validation: 0.824 },
};

/**
 * Rule for next 10 seconds: time since the existing detector last raised an alert. It needs no training on this
 * target, but it reuses the trained current-flow detector (lstm_attention_detection_v1) and remembers the whole
 * session, beyond the 50-flow input. experiments/next10s_forecasting_v1/report.md, sections 4 and 5.
 * Not one of the four benchmarked models.
 */
export const RECENCY_RULE_F10: Record<Split, { prAuc: number; rocAuc: number }> = {
  Test: { prAuc: 0.9226, rocAuc: 0.7802 },
  Validation: { prAuc: 0.912, rocAuc: 0.694 },
};

/** backend/ml/data_pipeline/cicids2018/output/diagnostics/leakage_checks.json: every entry passed. */
export const LEAKAGE_CHECKS_PASSED = 11;

/**
 * Next 5 flows, test PR-AUC of an oracle that reads the true labels of the 50 input flows (not deployable).
 * experiments/next5_baselines_v1/report.md, section 3.
 */
export const LABEL_ORACLE_F5_PR_AUC = 0.5798;
