// NEXTRACE AI -- Fixed sample values shown on the Admin Dashboard and System Health pages.
// They are placeholders, not measurements of the running system. Shared with the Investigation
// Assistant so it quotes exactly what the pages show, and says they are samples.

export const SERVICES = [
  { name: 'Application Backend', status: 'Healthy', type: 'Server' },
  { name: 'Forecasting Engine', status: 'Healthy', type: 'Server' },
  { name: 'Forensic Engine', status: 'Degraded', type: 'Server' },
  { name: 'PostgreSQL', status: 'Healthy', type: 'Database' },
  { name: 'Redis', status: 'Healthy', type: 'Database' },
  { name: 'Object/File Storage', status: 'Healthy', type: 'Cloud' },
];

export const EVENTS = [
  { time: '10 mins ago', message: 'Forensic Engine latency spike detected (>2000ms).', type: 'warning' },
  { time: '1 hour ago', message: 'Database backup completed successfully.', type: 'info' },
  { time: '2 hours ago', message: 'Telemetry data source (Switch-A) reconnected.', type: 'info' },
  { time: '5 hours ago', message: 'Redis connection timed out briefly. Recovered automatically.', type: 'warning' },
];

export const DEGRADED_BANNER = {
  title: 'System Degraded',
  detail: 'Forensic Engine is experiencing high latency. Some historical analyses may be delayed.',
};

export const RESOURCE_USAGE = [
  { label: 'CPU Usage', val: 45 },
  { label: 'Memory', val: 78 },
  { label: 'Storage', val: 32 },
];

export const JOBS = { active: '3', completedToday: '12', telemetrySources: '12/12' };

export const ADMIN_CARDS = { dataSources: '12', runningJobs: '3', systemStatus: '100% Healthy' };

export const CORE_SERVICES = [
  { service: 'Application Backend', status: 'Healthy', uptime: '99.9%' },
  { service: 'Forecasting Engine', status: 'Healthy', uptime: '99.9%' },
  { service: 'Forensic Engine', status: 'Healthy', uptime: '99.8%' },
  { service: 'PostgreSQL Database', status: 'Healthy', uptime: '99.9%' },
];

export const RECENT_ACTIVITY = [
  { user: 'soc.analyst1', action: 'Started Live Simulation', time: '10 mins ago' },
  { user: 'soc.analyst2', action: 'Generated Forensic Report', time: '1 hour ago' },
  { user: 'admin', action: 'Added new SOC User', time: '3 hours ago' },
  { user: 'system', action: 'Database Backup Completed', time: '5 hours ago' },
];
