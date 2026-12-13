// NEXTRACE AI — The page's one primary action: build the incident report (Aceternity Stateful Button).
// It saves a report and opens it. It never claims to contain or block anything on the network.

import { useEffect, useRef, useState } from 'react';
import { Button as StatefulButton } from '@/components/kit/aceternity/stateful-button';

export function ReportButton({ onCreate, onOpen, id, compact }: {
  /** Saves the report and returns its route, or null if there is nothing to report. */
  onCreate: () => string | null;
  onOpen: (path: string) => void;
  id?: string;
  compact?: boolean;
}) {
  const path = useRef<string | null>(null);
  const [failed, setFailed] = useState(false);
  // Leaving the analysis while the confirmation shows must not pull the analyst to the report afterwards.
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  return (
    <span className="hpa-report">
      <StatefulButton
        id={id}
        className={compact ? 'sb-compact' : undefined}
        loadingLabel="Creating report"
        successLabel="Report created"
        onClick={() => {
          setFailed(false);
          path.current = onCreate();
          if (!path.current) throw new Error('No analysis result to report');
        }}
        onError={() => setFailed(true)}
        onDone={() => { if (mounted.current && path.current) onOpen(path.current); }}
      >
        Create incident report
      </StatefulButton>
      {failed && <span role="alert" className="hpa-error-text">The report could not be created.</span>}
    </span>
  );
}
