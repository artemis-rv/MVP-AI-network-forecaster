// NEXTRACE AI -- What is open on screen, so the Investigation Assistant can resolve "this" and "here".
// Pages publish it; only the assistant reads it.

import { useEffect } from 'react';
import { create } from 'zustand';

interface AssistantFocus {
  activityId: string | null;
  hostIp: string | null;
}

export const useAssistantFocus = create<AssistantFocus>(() => ({ activityId: null, hostIp: null }));

/** Publishes one open item while the calling component is mounted. */
export function usePublishFocus(key: keyof AssistantFocus, value: string | null) {
  useEffect(() => {
    useAssistantFocus.setState({ [key]: value });
    return () => useAssistantFocus.setState({ [key]: null });
  }, [key, value]);
}
