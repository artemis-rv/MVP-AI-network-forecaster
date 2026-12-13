// NEXTRACE AI — Attack timeline
// Activity-level timeline, optionally scoped to one entity, in its own bounded scroll area.

import { useState } from 'react';
import { useForecastStore } from '@/store/forecastStore';
import { useLiveStore } from '@/store/liveStore';
import { significantActivities } from '@/lib/activityGrouping';
import { ActivityTimeline } from '@/components/activity/ActivityTimeline';
import { ActivityInspector } from '@/components/activity/ActivityInspector';
import { activityHref } from '@/hooks/useFocusParam';

export function TimelinePanel({ entityIp, onInvestigate }: {
  /** Show only activities involving this host; null shows every activity. */
  entityIp: string | null;
  onInvestigate: (ip: string) => void;
}) {
  const { currentForecast } = useForecastStore();
  const { activities, session } = useLiveStore();
  const [inspectId, setInspectId] = useState<string | null>(null);
  const grouped = significantActivities(activities);
  const inspected = inspectId ? grouped.find(a => a.id === inspectId) ?? null : null;
  const showPrediction = !!currentForecast && !currentForecast.is_benign && (session?.running ?? false);

  return (
    <div>
      <ActivityTimeline
        activities={grouped}
        filterIp={entityIp ?? undefined}
        onSelect={a => setInspectId(a.id)}
        linkFor={a => activityHref(a.id)}
        predicted={showPrediction && currentForecast ? { stage: currentForecast.predicted_next_stage, target: currentForecast.target, confidence: currentForecast.confidence } : null}
        maxHeight={320}
        emptyText={entityIp ? 'No grouped activity involves this entity.' : 'No grouped activity yet.'}
      />

      {/* The last timeline entry is a rule-based forecast, not observed evidence. */}
      {inspected && (
        <ActivityInspector
          activity={inspected}
          live
          onInvestigate={ip => { setInspectId(null); onInvestigate(ip); }}
          onClose={() => setInspectId(null)}
        />
      )}
    </div>
  );
}
