import { useState, useMemo, useEffect, useId } from 'react';
import { AnimateIcon } from '@animate-ui/react/icons';
import { AutoHeight } from '@animate-ui/react/primitives/effects/auto-height';
import { Cancel01 } from '@/components/animate-ui/icons/hugeicons/cancel-01';
import { Search01 } from '@/components/animate-ui/icons/hugeicons/search-01';
import { HoverFacts, HoverInfo } from '@/components/ui/motion/HoverInfo';
import { useSimplifiedSimulatorStore } from '@/store/simplifiedSimulatorStore';

interface MitreMatrixTechnique {
  id: string;
  name: string;
  tactic: string;
  description: string;
  detection: string;
  mitigation: string;
  defaultHost?: string;
}

const MITRE_TACTICAL_COLUMNS: { tactic: string; techniques: MitreMatrixTechnique[] }[] = [
  {
    tactic: 'Initial Access',
    techniques: [
      {
        id: 'T1190',
        name: 'Exploit Public-Facing Application',
        tactic: 'Initial Access',
        description: 'Adversaries compromise internet-exposed systems like perimeter gateways, NGINX web servers, or VPN routers.',
        detection: 'Anomalous inbound HTTP request bodies (JNDI, SQLi syntax), spikes in connection rate to port 80/443.',
        mitigation: 'Implement Web Application Firewall (WAF), enforce patch management for public-facing assets.',
        defaultHost: 'Perimeter Gateway / DMZ Web Server'
      },
      {
        id: 'T1566',
        name: 'Phishing',
        tactic: 'Initial Access',
        description: 'Spearphishing attachments or malicious links targeting corporate staff workstations.',
        detection: 'Inbound email telemetry containing suspicious macro attachments or lookalike sender domains.',
        mitigation: 'Anti-phishing email filtering, user security awareness training, endpoint execution protection.',
        defaultHost: 'Corporate Workstation-HR'
      },
    ]
  },
  {
    tactic: 'Execution & PrivEsc',
    techniques: [
      {
        id: 'T1068',
        name: 'Exploitation for Privilege Escalation',
        tactic: 'Privilege Escalation',
        description: 'Adversary exploits local OS flaw to elevate privileges to SYSTEM or root authority.',
        detection: 'Unusual process token impersonation, unexpected kernel module loading, Defender SmartScreen alerts.',
        mitigation: 'Deploy Endpoint Detection and Response (EDR), enforce principle of least privilege.',
        defaultHost: 'Admin Workstation'
      },
      {
        id: 'T1059',
        name: 'Command & Scripting Interpreter',
        tactic: 'Execution',
        description: 'Execution of malicious PowerShell, Bash, or WMI commands to orchestrate internal persistence.',
        detection: 'Script block logging, base64-encoded command line arguments, unusual parent-child process pairs.',
        mitigation: 'Enable PowerShell Constrained Language Mode, restrict script execution policies.',
        defaultHost: 'App Core Server'
      }
    ]
  },
  {
    tactic: 'Discovery',
    techniques: [
      {
        id: 'T1046',
        name: 'Network Service Discovery',
        tactic: 'Discovery',
        description: 'Adversary enumerates listening TCP/UDP services on internal subnets to find lateral jump points.',
        detection: 'High volume of TCP SYN packets across sequential ports (22, 80, 445, 3389, 5432) from single host.',
        mitigation: 'Internal network micro-segmentation, zero-trust network access (ZTNA), port scan threshold alarms.',
        defaultHost: 'Internal Services LAN'
      },
      {
        id: 'T1018',
        name: 'Remote System Discovery',
        tactic: 'Discovery',
        description: 'Identifying other systems on the domain or enterprise network via NetBIOS, ping sweeps, or ARP queries.',
        detection: 'Rapid ARP or ICMP sweeps originating from a single compromised internal workstation.',
        mitigation: 'Disable NetBIOS over TCP/IP where unnecessary, alert on cross-subnet broadcast anomalies.',
        defaultHost: 'Workstation Subnet'
      }
    ]
  },
  {
    tactic: 'Lateral Movement',
    techniques: [
      {
        id: 'T1021.002',
        name: 'SMB / Windows Admin Shares',
        tactic: 'Lateral Movement',
        description: 'Adversary leverages administrative shares (C$, IPC$, ADMIN$) over port 445 to execute commands remotely.',
        detection: 'High volume of SMB Tree Connect events to admin shares from non-admin internal IPs.',
        mitigation: 'Block port 445 between workstations, deploy Microsoft LAPS, disable SMBv1 entirely.',
        defaultHost: 'Admin Workstation / Corporate LAN'
      },
      {
        id: 'T1021.001',
        name: 'Remote Desktop Protocol (RDP)',
        tactic: 'Lateral Movement',
        description: 'Interactive graphical logon across internal networks using harvested domain administrator credentials.',
        detection: 'RDP connections (port 3389) outside standard working hours or between unusual workstation pairs.',
        mitigation: 'Require MFA for RDP sessions, restrict port 3389 to dedicated jump boxes, enable NLA.',
        defaultHost: 'Admin Workstation'
      }
    ]
  },
  {
    tactic: 'Credential Access',
    techniques: [
      {
        id: 'T1003.002',
        name: 'OS Credential Dumping: Zerologon / SAM',
        tactic: 'Credential Access',
        description: 'Adversary exploits Netlogon authentication flaws (CVE-2020-1472) to compromise Domain Controller accounts.',
        detection: 'Zero-key Netlogon authentication requests followed by DC computer account password reset.',
        mitigation: 'Apply Microsoft Zerologon security update, isolate Active Directory Domain Controllers on secure VLAN.',
        defaultHost: 'Domain Controller (AD)'
      },
      {
        id: 'T1110',
        name: 'Brute Force / Password Spraying',
        tactic: 'Credential Access',
        description: 'Systematic testing of passwords against SSH, RDP, or LDAP services across multiple accounts.',
        detection: 'Repeated Event ID 4625 (Failed Logon) from a single IP targeting multiple distinct usernames.',
        mitigation: 'Account lockout thresholds, smart lockout, mandatory multi-factor authentication (MFA).',
        defaultHost: 'Identity Tier'
      }
    ]
  },
  {
    tactic: 'Exfiltration & Impact',
    techniques: [
      {
        id: 'T1048',
        name: 'Exfiltration Over Alternative Protocol',
        tactic: 'Exfiltration & Impact',
        description: 'Adversary extracts sensitive database records over encrypted channels directly to external C2 node.',
        detection: 'Abnormal outbound data transfer volumes (>100MB) from database subnet to foreign IP addresses.',
        mitigation: 'Strict egress firewall filtering, database encryption at rest, data loss prevention (DLP) proxies.',
        defaultHost: 'Production SQL Database'
      },
      {
        id: 'T1486',
        name: 'Data Encrypted for Impact (Ransomware)',
        tactic: 'Exfiltration & Impact',
        description: 'Adversary encrypts critical files and databases to disrupt business operations and extort the organization.',
        detection: 'Mass file renaming operations, sudden I/O spikes, creation of ransom note text files.',
        mitigation: 'Immutable offline backups, honeypot canary files, EDR behavior-based ransomware blockers.',
        defaultHost: 'Core File & Database Storage'
      }
    ]
  }
];

type TechniqueStatus = 'executed' | 'candidate' | 'projected' | 'monitored';

// Solid pill per status; card weight is set by the matching .fs-tech modifier.
const STATUS_BADGE: Record<TechniqueStatus, { label: string; tone: string }> = {
  executed: { label: 'Executed', tone: 'critical' },
  candidate: { label: 'Next target', tone: 'open' },
  projected: { label: 'Projected', tone: 'future' },
  monitored: { label: 'Monitored', tone: 'outline' },
};

function StatusBadge({ status }: { status: TechniqueStatus }) {
  const { label, tone } = STATUS_BADGE[status];
  return <span className={`fs-badge fs-badge--${tone}`}>{label}</span>;
}

export function MitreMappingView() {
  const { status: simStatus, attackChain, candidateEdges, projectedPlan, snapshotNodes } = useSimplifiedSimulatorStore();
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedTactic, setSelectedTactic] = useState<string>('ALL');

  // Map execution status for each technique
  const techniqueStatusMap = useMemo(() => {
    const map = new Map<string, {
      status: TechniqueStatus;
      step?: number;
      target?: string;
      confidence?: number;
    }>();

    // Check confirmed attack chain
    attackChain.forEach(step => {
      const id = step.techniqueId || step.technique.split(':')[0].trim();
      map.set(id, { status: 'executed', step: step.step, target: step.targetId, confidence: step.confidence });
    });

    // Check immediate candidate (a completed run has no next target)
    if (simStatus !== 'completed' && candidateEdges.length > 0) {
      const best = candidateEdges[0];
      const id = best.techniqueId || best.technique.split(':')[0].trim();
      if (!map.has(id) || map.get(id)?.status !== 'executed') {
        map.set(id, { status: 'candidate', confidence: best.confidence, target: best.target });
      }
    }

    // Check future projected plan
    projectedPlan.forEach(p => {
      const id = p.techniqueId || p.techniqueName.split(':')[0].trim();
      if (!map.has(id)) {
        map.set(id, { status: 'projected', step: p.step, target: p.targetName, confidence: p.confidence });
      }
    });

    return map;
  }, [simStatus, attackChain, candidateEdges, projectedPlan]);

  // Flattened techniques list for the table
  const allTechniques = useMemo(() => {
    const list: (MitreMatrixTechnique & { status: TechniqueStatus })[] = [];
    MITRE_TACTICAL_COLUMNS.forEach(col => {
      col.techniques.forEach(t => {
        list.push({ ...t, status: techniqueStatusMap.get(t.id)?.status ?? 'monitored' });
      });
    });
    return list;
  }, [techniqueStatusMap]);

  const filteredTechniques = useMemo(() => {
    return allTechniques.filter(t => {
      const matchesSearch = t.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
        t.id.toLowerCase().includes(searchTerm.toLowerCase()) ||
        t.tactic.toLowerCase().includes(searchTerm.toLowerCase()) ||
        t.mitigation.toLowerCase().includes(searchTerm.toLowerCase());
      const matchesTactic = selectedTactic === 'ALL' || t.tactic === selectedTactic;
      return matchesSearch && matchesTactic;
    });
  }, [allTechniques, searchTerm, selectedTactic]);

  // Held by id so an open dialog follows the status while the simulation advances.
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selectedTechnique = allTechniques.find(t => t.id === selectedId);
  const titleId = useId();

  useEffect(() => {
    if (!selectedId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSelectedId(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selectedId]);

  return (
    <div className="fs-mitre">
      {/* Header and legend */}
      <div className="fs-card fs-mitre__intro">
        <div>
          <div className="fs-heading">
            <h2 className="fs-label">MITRE ATT&CK matrix and tactical mapping</h2>
            <span className="fs-badge fs-badge--outline">Enterprise matrix v14</span>
          </div>
          <p className="fs-meta">
            Full cross-mapping of observed adversary progression, predicted lateral jumps, and SOC mitigation playbooks.
          </p>
        </div>

        <ul className="fs-legend fs-meta">
          <li><span className="fs-swatch fs-swatch--confirmed" />Executed / compromised</li>
          <li><span className="fs-swatch fs-swatch--candidate" />Active prediction (next step)</li>
          <li><span className="fs-swatch fs-swatch--projected" />Projected vector</li>
          <li><span className="fs-swatch fs-swatch--baseline" />Monitored</li>
        </ul>
      </div>

      {/* ── ATT&CK Matrix Grid ── */}
      <div style={{ minWidth: 0 }}>
        <h3 className="fs-label">Tactical progression matrix</h3>
        <div className="fs-matrix-scroll">
          <div className="fs-matrix">
            {MITRE_TACTICAL_COLUMNS.map(col => (
              <div key={col.tactic} className="fs-card fs-matrix__col">
                <div className="fs-item-title fs-matrix__tactic">{col.tactic}</div>
                <div className="fs-matrix__list">
                  {col.techniques.map(tech => {
                    const info = techniqueStatusMap.get(tech.id);
                    const status = info?.status ?? 'monitored';
                    const rows: [string, string][] = [['Status', STATUS_BADGE[status].label]];
                    if (info?.step !== undefined) rows.push(['Step', String(info.step)]);
                    // Projected steps carry the host's name, the others its id.
                    if (info?.target) rows.push(['Target', snapshotNodes.find(n => n.id === info.target)?.name ?? info.target]);
                    if (info?.confidence !== undefined) rows.push(['Simulated confidence', `${info.confidence}%`]);
                    return (
                      <HoverInfo key={tech.id} content={<HoverFacts title={`${tech.id} ${tech.name}`} rows={rows} hint={tech.description} />}>
                        <div tabIndex={0} className={`fs-tech fs-tech--${status}`}>
                          <div className="fs-tech__top">
                            <span className="fs-mono">{tech.id}</span>
                            {status !== 'monitored' && <StatusBadge status={status} />}
                          </div>
                          <div className="fs-item-title">{tech.name}</div>
                          <div className="fs-meta">Asset: {tech.defaultHost}</div>
                        </div>
                      </HoverInfo>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* ── Filter Bar & Mapping Table ── */}
      <div className="fs-card">
        <div className="fs-row" style={{ flexWrap: 'wrap' }}>
          <h3 className="fs-label">Technique details and defensive playbook</h3>

          <div className="fs-filters">
            <AnimateIcon animateOnHover asChild>
              <div className="fs-search">
                <Search01 size={14} aria-hidden="true" />
                <input
                  type="text"
                  aria-label="Search techniques"
                  placeholder="Search technique or CVE..."
                  value={searchTerm}
                  onChange={e => setSearchTerm(e.target.value)}
                />
              </div>
            </AnimateIcon>

            <select
              className="fs-select"
              aria-label="Filter by tactic"
              value={selectedTactic}
              onChange={e => setSelectedTactic(e.target.value)}
            >
              <option value="ALL">All Tactics</option>
              {MITRE_TACTICAL_COLUMNS.map(c => (
                <option key={c.tactic} value={c.tactic}>{c.tactic}</option>
              ))}
            </select>
          </div>
        </div>

        {/* Table */}
        <AutoHeight className="fs-table-reveal">
          <div className="fs-table-scroll">
            <table className="fs-table">
              <thead>
                <tr>
                  <th>ID</th>
                  <th>Technique and tactic</th>
                  <th>Target entity</th>
                  <th>Status</th>
                  <th>Detection telemetry</th>
                  <th>SOC playbook mitigation</th>
                </tr>
              </thead>
              <tbody>
                {filteredTechniques.map(tech => (
                  <tr
                    key={tech.id}
                    className={tech.status === 'executed' ? 'fs-tr--executed' : undefined}
                    tabIndex={0}
                    onClick={() => setSelectedId(tech.id)}
                    onKeyDown={e => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setSelectedId(tech.id);
                      }
                    }}
                  >
                    <td className="fs-mono fs-td--strong">{tech.id}</td>
                    <td>
                      <div className="fs-item-title">{tech.name}</div>
                      <div className="fs-meta">{tech.tactic}</div>
                    </td>
                    <td>{tech.defaultHost}</td>
                    <td><StatusBadge status={tech.status} /></td>
                    <td style={{ maxWidth: 280 }}>{tech.detection}</td>
                    <td className="fs-td--strong" style={{ maxWidth: 300 }}>{tech.mitigation}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {filteredTechniques.length === 0 && <div className="fs-meta fs-empty">No techniques match this filter.</div>}
          </div>
        </AutoHeight>
      </div>

      {/* ── Technique Details Modal ── */}
      {selectedTechnique && (
        <div className="fs-backdrop" onClick={() => setSelectedId(null)}>
          <div
            className="fs-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            onClick={e => e.stopPropagation()}
          >
            <div className="fs-modal__head">
              <div className="fs-modal__heading">
                <span className="fs-mono">{selectedTechnique.id}</span>
                <h3 className="fs-item-title" id={titleId}>{selectedTechnique.name}</h3>
                <StatusBadge status={selectedTechnique.status} />
              </div>
              <AnimateIcon animateOnHover asChild>
                <button type="button" className="fs-icon-btn" onClick={() => setSelectedId(null)} aria-label="Close technique details" autoFocus>
                  <Cancel01 size={16} aria-hidden="true" />
                </button>
              </AnimateIcon>
            </div>

            <div className="fs-modal__body">
              <div>
                <div className="fs-label">SOC playbook mitigation</div>
                <div className="fs-item-title">{selectedTechnique.mitigation}</div>
              </div>
              <div>
                <div className="fs-label">Detection telemetry</div>
                <div className="fs-text">{selectedTechnique.detection}</div>
              </div>
              <div>
                <div className="fs-label">Description</div>
                <div className="fs-text">{selectedTechnique.description}</div>
              </div>
              <div>
                <div className="fs-label">Target asset type</div>
                <div className="fs-text">{selectedTechnique.defaultHost}</div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
