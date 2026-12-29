import { lazy, type ComponentType } from 'react';

/** Every page is its own small file, downloaded when first needed (or a moment before, see preload). */
const page = <K extends string>(load: () => Promise<Record<K, ComponentType>>, name: K) => {
  const get = () => load().then((m) => ({ default: m[name] }));
  return { get, Page: lazy(get) };
};

export const PAGES = {
  leave: page(() => import('./pages/MyLeave'), 'MyLeave'),
  apply: page(() => import('./pages/ApplyLeave'), 'ApplyLeave'),
  edit: page(() => import('./pages/ApplyLeave'), 'EditLeave'),
  request: page(() => import('./pages/RequestDetail'), 'RequestDetail'),
  approvals: page(() => import('./pages/Approvals'), 'Approvals'),
  approval: page(() => import('./pages/ApprovalDetail'), 'ApprovalDetail'),
  dashboard: page(() => import('./pages/Dashboard'), 'Dashboard'),
  requests: page(() => import('./pages/RequestsPage'), 'RequestsPage'),
  calendar: page(() => import('./pages/CalendarPage'), 'CalendarPage'),
  holidays: page(() => import('./pages/HolidaysPage'), 'HolidaysPage'),
  team: page(() => import('./pages/TeamPage'), 'TeamPage'),
  people: page(() => import('./pages/PeoplePage'), 'PeoplePage'),
  reports: page(() => import('./pages/ReportsPage'), 'ReportsPage'),
  audit: page(() => import('./pages/AuditPage'), 'AuditPage'),
  settings: page(() => import('./pages/SettingsPage'), 'SettingsPage'),
  notifications: page(() => import('./pages/NotificationsPage'), 'NotificationsPage'),
  join: page(() => import('./pages/JoinTeam'), 'JoinTeam'),
};

export function preload(path: string) {
  const key = path.split('/')[1] as keyof typeof PAGES;
  PAGES[key]?.get().catch(() => {}); // offline is fine here: the page itself reports it if opened
}
