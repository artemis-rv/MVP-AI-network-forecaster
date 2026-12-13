// NEXTRACE AI — Evidence: capture details, SHA-256 integrity and the raw lines, collapsed by default.
// The code blocks are static text: no typing effect, no highlighter.

import { useState } from 'react';
import { ShieldAlert, ShieldCheck, ShieldQuestion } from 'lucide-react';
import { AnimateIcon } from '@animate-ui/react/icons';
import { CheckmarkCircle02 } from '@/components/animate-ui/icons/hugeicons/checkmark-circle-02';
import { Copy01 } from '@/components/animate-ui/icons/hugeicons/copy-01';
import type { EvidenceIntegrity, HistoricalResult } from '@/types/historical';
import type { ResourceIndicator } from './overviewIndicators';
import { Disclosure } from './Disclosure';
import { clock, dateTime, formatBytes, formatDuration, hostName, plural } from './format';

const STATUS: Record<EvidenceIntegrity['status'], { word: string; Icon: typeof ShieldCheck; note: string }> = {
  VERIFIED: { word: 'verified', Icon: ShieldCheck, note: 'SHA-256 computed from the uploaded file on receipt. Re-hash the original capture to confirm it is unchanged.' },
  SIMULATED: { word: 'simulated', Icon: ShieldAlert, note: 'Built-in demo capture: the hash is a labelled placeholder, not a hash of real evidence.' },
  UNAVAILABLE: { word: 'unavailable', Icon: ShieldQuestion, note: 'No hash was recorded for this capture.' },
};

function CodeBlock({ title, text, empty }: { title: string; text: string; empty: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <figure className="hpa-code">
      <figcaption>
        <span>{title}</span>
        {text && (
          <AnimateIcon animateOnHover asChild>
            <button type="button" aria-label={`Copy ${title}`} onClick={() => {
              navigator.clipboard.writeText(text).then(() => {
                setCopied(true);
                setTimeout(() => setCopied(false), 2000);
              });
            }}>
              {copied ? <CheckmarkCircle02 size={14} aria-hidden="true" /> : <Copy01 size={14} aria-hidden="true" />} {copied ? 'Copied' : 'Copy'}
            </button>
          </AnimateIcon>
        )}
      </figcaption>
      <pre tabIndex={0}><code>{text || empty}</code></pre>
    </figure>
  );
}

export function EvidencePanel({ result, integrity, filename, jobId, resources }: {
  result: HistoricalResult;
  integrity: EvidenceIntegrity | null;
  filename: string;
  jobId: string | null;
  resources: ResourceIndicator[];
}) {
  const [open, setOpen] = useState(false);
  const kind = integrity?.status ?? 'UNAVAILABLE';
  const status = STATUS[kind];
  const protoTotal = result.protocol_distribution.reduce((sum, p) => sum + p.count, 0) || 1;

  const facts: [string, string][] = [
    ['Capture file', filename || '—'],
    ['Analysis ID', jobId ?? '—'],
    ['File size', integrity?.file_size ? formatBytes(integrity.file_size) : 'Not recorded'],
    ['Capture period', `${dateTime(result.start_timestamp)} to ${clock(result.end_timestamp * 1000)}`],
    ['Duration', formatDuration(result.duration_seconds)],
    ['Analysis window', `${result.window_seconds}s`],
    ['Traffic', `${plural(result.packet_count, 'packet')}, ${plural(result.flow_count, 'flow')}, ${plural(result.temporal_windows.length, 'window')}`],
    ['Protocol mix', result.protocol_distribution.map(p => `${p.protocol} ${Math.round((p.count / protoTotal) * 100)}%`).join(', ') || '—'],
    ['Top talkers', result.top_src_ips.slice(0, 3).map(x => x.ip).join(', ') || '—'],
    ...(integrity ? [
      ['Uploaded', dateTime(integrity.upload_timestamp)],
      ['Processing completed', dateTime(integrity.processing_completed)],
    ] as [string, string][] : []),
  ];

  const requests = resources
    .map(r => `${r.kind} ${r.value}\n    ${r.src} -> ${r.dst}:${r.port}${r.count > 1 ? `  x${r.count}` : ''}`)
    .join('\n');
  const flagged = result.suspicious_events
    .map(e => `${clock(e.timestamp * 1000)}  ${e.protocol.padEnd(4)}  ${e.src_ip} -> ${hostName(e.dst_ip)}${e.port ? `:${e.port}` : ''}  ${e.type}`)
    .join('\n');

  return (
    <section className="hpa-card hpa-section" data-tour="hist-evidence">
      <Disclosure open={open} onOpenChange={setOpen} className="hpa-evidence" label={
        <>
          <span className="hpa-title">Evidence</span>
          <span className="hpa-badge" data-status={kind}>
            <status.Icon size={14} aria-hidden /> SHA-256 {status.word}
          </span>
        </>
      }>
        <dl className="hpa-facts">
          {facts.map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd className="hpa-mono">{v}</dd>
            </div>
          ))}
        </dl>
        <CodeBlock title="SHA-256" text={integrity?.sha256 ?? ''} empty="Hash not available for this capture" />
        <p className="hpa-2">{status.note}</p>
        <CodeBlock title="Requests and file paths" text={requests} empty="No file paths or HTTP requests were recorded in this capture" />
        <CodeBlock title="Flagged flows" text={flagged} empty="No flows were flagged in this capture" />
      </Disclosure>
    </section>
  );
}
