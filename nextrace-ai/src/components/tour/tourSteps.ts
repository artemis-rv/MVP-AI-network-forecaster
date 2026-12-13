// NEXTRACE AI — Guided tour content
// Steps anchor to real elements (data-tour attributes or stable ids). Missing anchors are skipped,
// so a step never points at empty space when a panel is not rendered (e.g. no session running).

export interface TourStep {
  selector: string;
  title: string;
  body: string;
}

const GLOBAL: TourStep[] = [
  { selector: '[data-tour="sidebar"]', title: 'Platform Navigation', body: 'The workflow runs top to bottom. Let\'s explore the core capabilities of NEXTRACE AI.' },
  { selector: 'a[href="/live-monitoring"]', title: 'Live Monitoring', body: 'Start a session to monitor real-time traffic. Suspicious packets are grouped into activities, and an attack timeline builds chronologically.' },
  { selector: 'a[href="/attack-prediction"]', title: 'Attack Prediction', body: 'Track the kill-chain with the Attack Stage Map. It marks stages as Observed or Predicted. You can also generate comprehensive incident reports here.' },
  { selector: 'a[href="/historical-pcap"]', title: 'Historical Analysis', body: 'Upload PCAPs to get AI plain-language summaries of attacks and generate a report.' },
  { selector: 'a[href="/alerts"]', title: 'Alert Notifications', body: 'Intelligent triage. Instead of a flood of events, hundreds of related packets update a single, consolidated alert.' },
  { selector: '[data-tour="search"]', title: 'Global Search', body: 'Press Ctrl + K anywhere to instantly search for an IP, alert, or investigation.' },
];

const PAGES: { prefix: string; steps: TourStep[] }[] = [
  {
    prefix: '/live-monitoring',
    steps: [
      { selector: '[data-tour="live-controls"]', title: 'Start a session', body: 'Choose benign or suspicious demo traffic and a temporal window, then press Start. Figures appear within about a second.' },
      { selector: '[data-tour="live-activities"]', title: 'Detected activities', body: 'Suspicious packets are grouped by similarity into activities (scan, brute force, lateral movement…). Each row is one alert-worthy activity. Click a row to open it on Attack Prediction with its attacker selected and its packets highlighted.' },
      { selector: '[data-tour="live-timeline"]', title: 'Attack timeline', body: 'Detections, escalations and changes in chronological order. Click an entry to see what it means and which assets it affects, then jump to that activity.' },
    ],
  },
  {
    prefix: '/attack-prediction',
    steps: [
      { selector: '[data-tour="prediction-side"]', title: 'Stage and entity', body: 'Current and next stage, time to the next host, and the suspicious, victim and next-target IPs. Click an IP to open it below: its activities (click one to highlight its packets in the raw stream) and the hosts it talked to.' },
      { selector: '[data-tour="entity-graph"]', title: 'Entity graph', body: 'Click any host to investigate it. The selection is kept in the address bar, so Back returns to the previous host.' },
      { selector: '[data-tour="prediction-tabs"]', title: 'Timeline and evidence', body: 'The attack timeline and raw packets of the selected host, and why the stage was predicted.' },
      { selector: '#generate-live-report-btn', title: 'Generate a report', body: 'Builds an incident report from this session: summary, stage map, affected assets, recommended actions, evidence and limitations. Exportable as PDF, Markdown or JSON.' },
    ],
  },
  {
    prefix: '/historical-pcap',
    steps: [
      { selector: '[data-tour="hist-decision"]', title: 'What to do now', body: 'The most severe activity, the recommended action for it, the affected assets and the attack stage. The button saves an incident report; it does not change the network.' },
      { selector: '[data-tour="stage-map"]', title: 'Where the attack got to', body: 'One segment per kill-chain stage, filled when observed. Click a filled segment to inspect the most severe activity behind it.' },
      { selector: '[data-tour="hist-indicators"]', title: 'Indicators found', body: 'The top three from requested files, domains, flagged hosts and credential activity. Show all adds the rest and every detector indicator.' },
      { selector: '[data-tour="hist-timeline"]', title: 'Timeline', body: 'Traffic per time window, the most severe event pinned, then one line per activity in time order. Click a line to inspect it.' },
      { selector: '[data-tour="hist-relationships"]', title: 'Who reached whom', body: 'The attack path by default. Expand for the host table or the full relationship graph.' },
      { selector: '[data-tour="hist-evidence"]', title: 'Evidence', body: 'Collapsed until needed: capture details, SHA-256 integrity status, requested paths and flagged flows.' },
    ],
  },
  {
    prefix: '/alerts',
    steps: [
      { selector: '[data-tour="alert-kpis"]', title: 'Triage overview', body: 'Click a card to filter the alerts by severity or status.' },
      { selector: '[data-tour="alert-table"]', title: 'Alert queue', body: 'Open an alert to see what it means, the affected assets, recommended actions, and how many events it aggregates.' },
    ],
  },
  {
    prefix: '/reports/',
    steps: [
      { selector: '[data-tour="report-kpis"]', title: 'Headline figures', body: 'Taken from the analysed data. The same figures appear on page 1 of the PDF.' },
      { selector: '#export-pdf-btn', title: 'Export', body: 'The PDF contains exactly what this page shows and runs to as many pages as the data needs.' },
    ],
  },
  {
    prefix: '/',
    steps: [
      { selector: '#top-risk-entities', title: 'Top risk entities', body: 'Only hosts with observed suspicious behaviour appear here. Click one to open an investigation.' },
    ],
  },
];

export function stepsFor(pathname: string, includeGlobal: boolean): TourStep[] {
  const page = PAGES.find(p => (p.prefix === '/' ? pathname === '/' : pathname.startsWith(p.prefix)));
  return [...(includeGlobal ? GLOBAL : []), ...(page?.steps ?? [])];
}
