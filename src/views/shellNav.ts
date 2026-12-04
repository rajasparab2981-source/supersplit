// Two small decisions of the app shell, kept here so they can be tested for
// every view name: which tab is lit, and where the header's back arrow goes.

export type TabName = 'home' | 'groups' | 'trips' | 'profile';
export interface ShellView { name: string; from?: string; groupId?: string; tripId?: string; [key: string]: unknown }

/** Every view the shell can show. */
export const VIEW_NAMES = [
  'home', 'groups', 'trips', 'profile', 'analytics', 'premium', 'admin', 'sources', 'estimate', 'settlements', 'group', 'planner', 'trip',
] as const;

const TABS: readonly string[] = ['home', 'groups', 'trips', 'analytics', 'profile'];

/** The tab shown as active for a view. */
export function activeTabFor(view: ShellView): string {
  if (view.name === 'analytics') return 'home';
  if (view.name === 'premium' || view.name === 'admin' || view.name === 'sources') return 'profile';
  if (view.name === 'estimate') return 'trips';
  if (view.name === 'settlements') return view.groupId ? 'groups' : 'home';
  if (TABS.includes(view.name)) return view.name;
  if (view.name === 'planner' || view.from === 'planner') return 'trips';
  return view.from || 'groups';
}

/**
 * Where the back arrow of the Premium page leads: the tab it was opened from,
 * the estimator when it was opened from there, otherwise Profile.
 */
export function premiumBackTarget(from: string | undefined): ShellView {
  if (from === 'estimate') return { name: 'estimate' };
  return { name: from && TABS.includes(from) ? from : 'profile' };
}

/** The view the header's back arrow leads to, or null for a top-level tab (no arrow). */
export function backTargetFor(view: ShellView): ShellView | null {
  switch (view.name) {
    case 'home': case 'groups': case 'trips': case 'profile': return null;
    case 'analytics': return { name: 'home' };
    case 'premium': return premiumBackTarget(view.from);
    case 'admin': case 'sources': return { name: 'profile' };
    case 'estimate': return { name: 'trips' };
    case 'settlements': return view.groupId && view.from === 'group' ? { name: 'group', groupId: view.groupId } : { name: 'home' };
    case 'group': return { name: 'groups' };
    case 'planner': return { name: 'trips' };
    default:
      // A trip: back to the Planner it was opened from, the tab it was opened from, or its group.
      if (view.from === 'planner') return { name: 'planner', groupId: view.groupId, tripId: view.tripId };
      return view.from && view.from !== 'groups' ? { name: view.from } : { name: 'group', groupId: view.groupId };
  }
}
