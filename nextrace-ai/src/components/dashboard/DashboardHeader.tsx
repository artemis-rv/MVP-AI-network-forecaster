import { useEffect, useState } from 'react';
import { format } from 'date-fns';
import { useLiveStore } from '@/store/liveStore';

export function DashboardHeader() {
  const [now, setNow] = useState(new Date());

  useEffect(() => {
    const interval = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(interval);
  }, []);

  const activities = useLiveStore(state => state.activities);
  const runId = useLiveStore(state => state.runId);
  const suspicious = activities.filter(a => a.significant).length;

  const hour = now.getHours();
  const greeting =
    hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';

  return (
    <header className="sd-header">
      <div>
        <h1 className="sd-title">{greeting}, SOC Analyst</h1>
        <p className="sd-subtitle">
          {suspicious > 0
            ? `${suspicious} suspicious activit${suspicious === 1 ? 'y' : 'ies'} observed in the current run.`
            : runId ? 'No suspicious activity observed in the current run.' : 'No live run yet.'}
        </p>
      </div>
      <div className="sd-meta sd-num">
        {format(now, 'EEEE, dd MMM yyyy')} · {format(now, 'HH:mm')} · Live demo
      </div>
    </header>
  );
}
