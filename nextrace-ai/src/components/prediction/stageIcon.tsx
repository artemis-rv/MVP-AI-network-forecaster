import { Search, Key, ArrowLeftRight, UploadCloud, CheckCircle2, Pause } from 'lucide-react';

export function stageIcon(stage: string, size = 14): React.ReactNode {
  const icons: Record<string, React.ReactNode> = {
    'Reconnaissance':    <Search size={size} />,
    'Initial Access':    <Key size={size} />,
    'Lateral Movement':  <ArrowLeftRight size={size} />,
    'Data Exfiltration': <UploadCloud size={size} />,
    'Normal Activity':   <CheckCircle2 size={size} />,
    'No Active Session': <Pause size={size} />,
  };
  return icons[stage] ?? null;
}
