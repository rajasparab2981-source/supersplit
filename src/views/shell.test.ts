// Render smoke test for the five-tab shell screens with realistic data.
import { createElement as h } from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../db/db', () => ({
  DB: {
    getUser: () => ({ email: 'me@example.test' }),
    getProfile: () => ({ display_name: 'Asha Rao', upi_id: 'asha@oksbi' }),
    isStaging: () => false, signOut: async () => {}, updateProfile: async () => {},
  },
}));

import { BottomNav } from '../ui/BottomNav';
import { AnalyticsView } from './AnalyticsView';
import { HomeView } from './HomeView';
import { PremiumView } from './PremiumView';
import { ProfileView } from './ProfileView';
import { TripsView } from './TripsView';
import { VIEW_NAMES, activeTabFor, backTargetFor, premiumBackTarget, type ShellView } from './shellNav';

const groups = [{ id: 'g1', name: 'Goa Squad', emoji: '🏖️', color: '#00E5A0', created_at: '2026-11-01T00:00:00Z' }];
const trips = [{ id: 't1', group_id: 'g1', name: 'Goa Weekend', emoji: '🏖️', created_at: '2026-11-02T00:00:00Z' }];
const today = new Date().toISOString().slice(0, 10);
const expenses = [
  { id: 'e1', trip_id: 't1', group_id: 'g1', description: 'Dinner', amount: 300, paid_by: 'Asha', split_among: ['Asha', 'Bilal', 'Chirag'],
    shares: null, category: 'food', expense_date: today, created_at: '2026-11-03T10:00:00Z' },
  { id: 'settlement:s1', trip_id: 't1', group_id: 'g1', description: 'Bilal paid Asha', amount: 100, paid_by: 'Bilal', split_among: ['Asha'],
    shares: { Asha: 100 }, category: 'other', expense_date: today, created_at: '2026-11-04T10:00:00Z', is_settlement: true },
];
const selfMap = { g1: 'Asha' };
const groupSummaries = { g1: { totalSpent: 300, net: 100, hasSelf: true } };
const plan = { plan: 'trial', trial_ends_at: '2026-12-25T00:00:00Z', premium_until: null, days_left: 30 };
const noop = () => {};

describe('app shell screens render from real-shaped data', () => {
  it('Home shows balance, plan banner and recent activity', () => {
    const html = renderToString(h(HomeView as never, { name: 'Asha Rao', groups, trips, expenses, groupSummaries, selfMap, plan, premium: true,
      members: [{ id: 'm1', group_id: 'g1' }, { id: 'm2', group_id: 'g1' }], insights: ['Food is your biggest category.'] })).split('<!-- -->').join('');
    expect(html).toContain('Hi Asha');
    expect(html).toContain('+₹100');                                  // net balance
    for (const action of ['Add expense', 'Create group', 'Settle up', 'Plan a trip']) expect(html).toContain(action);
    expect(html).toContain('You have ₹100 pending from Goa Squad.');  // contextual card from the real balance
    expect(html).toContain('2 members');
    expect(html).toContain('Dinner');
    expect(html).toContain('Bilal paid Asha');
    expect(html).toContain('Food is your biggest category.');
    expect(html).toContain('Premium trial · 30 days left');
    // Services that are not built yet must not be advertised.
    for (const unbuilt of ['Budgets', 'Receipt Scanner', 'Reports']) expect(html).not.toContain(unbuilt);
  });

  it('Home with no groups and no plan still renders, with no invented cards', () => {
    const html = renderToString(h(HomeView as never, { name: '', groups: [], trips: [], expenses: [], groupSummaries: {}, selfMap: {}, plan: null }));
    expect(html).toContain('Create a group to start splitting.');
    expect(html).toContain('Create group');
    expect(html).not.toContain('Premium trial');
    expect(html).not.toContain('pending from');
    expect(html).not.toContain('Recent activity');
  });

  it('Analytics shows my share (₹100 of a ₹300 bill), not the bill', () => {
    const props = { expenses, selfMap, groups, trips, groupSummaries, toast: noop, onOpenPlan: noop };
    const free = renderToString(h(AnalyticsView as never, { ...props, premium: false }));
    expect(free).toContain('₹100');
    expect(free).toContain('₹200'); // paid for others
    expect(free).toContain('This is a Premium feature');
    expect(free).not.toContain('Last 7 days'); // free plan: this month / all time only
    const paid = renderToString(h(AnalyticsView as never, { ...props, premium: true }));
    expect(paid).toContain('Last 7 days');
    expect(paid).toContain('Download CSV');
    expect(paid).toContain('Owed to you');
    expect(paid).not.toContain('This is a Premium feature');
  });

  it('Trips lists trips with spending that excludes settlements', () => {
    const props = { groups, trips, tripTotals: { t1: { totalSpent: 300, net: 100, hasSelf: true, count: 1 } }, plannedTotals: { t1: 1000 },
      toast: noop, onOpenPlanner: noop, onGoGroups: noop, onOpenPlan: noop };
    const strip = (s: string) => s.split('<!-- -->').join('');
    const html = strip(renderToString(h(TripsView as never, { ...props, premium: true })));
    expect(html).toContain('Goa Weekend');
    expect(html).toContain('Spent of ₹1,000 planned');
    expect(html).toContain('₹300');
    expect(html).toContain('30% used');
    expect(renderToString(h(TripsView as never, { ...props, premium: false }))).toContain('Planning is part of Premium');
  });

  it('Profile shows the plan and details; free plan explains the pause', () => {
    expect(renderToString(h(ProfileView, { plan, toast: noop, onOpenPlan: noop }))).toContain('Premium trial');
    const free = renderToString(h(ProfileView, { plan: { ...plan, plan: 'free', days_left: 0 }, toast: noop, onOpenPlan: noop }));
    expect(free).toContain('Premium features are paused');
    expect(renderToString(h(ProfileView, { plan: null, toast: noop, onOpenPlan: noop }))).toContain('Sign out');
    // The data sources screen is offered to every signed-in user, once it is wired in.
    expect(renderToString(h(ProfileView as never, { plan: null, toast: noop, onOpenPlan: noop, onOpenSources: noop }))).toContain('Data sources and licences');
    expect(renderToString(h(ProfileView, { plan: null, toast: noop, onOpenPlan: noop }))).not.toContain('Data sources and licences');
  });

  it('Premium page compares the plans and takes no payment', () => {
    const html = renderToString(h(PremiumView, { plan }));
    expect(html).toContain('Premium trial');
    expect(html).toContain('Smart Trip Planner');
    expect(html).toContain('Subscriptions are not open yet');
    expect(renderToString(h(PremiumView, { plan: null }))).toContain('Free plan');
  });

  it('Trips offers the cost estimator beside the blank plan when it is wired in', () => {
    const props = { groups, trips, tripTotals: {}, toast: noop, onOpenPlanner: noop, onGoGroups: noop, onOpenPlan: noop, premium: true };
    const html = renderToString(h(TripsView as never, { ...props, onEstimate: noop }));
    expect(html).toContain('Estimate a trip cost');
    expect(html).toContain('Start a blank plan');
  });

  it('Tab bar: Home, Groups, Add, Trips, Profile, with one active tab', () => {
    const html = renderToString(h(BottomNav, { active: 'trips', onChange: noop, onAdd: noop }));
    expect(html.match(/aria-current="page"/g)?.length).toBe(1);
    for (const label of ['Home', 'Groups', 'Add', 'Trips', 'Profile']) expect(html).toContain(label);
    expect(html).toContain('aria-label="Add expense"');
    expect(html).not.toContain('Analytics'); // reached from Home now
  });
});

// The two small decisions of the shell, for every view the app can show.
describe('active tab and back target, per view', () => {
  const g = 'g1', t = 't1';
  const cases: [string, ShellView, string, ShellView | null][] = [
    ['home', { name: 'home' }, 'home', null],
    ['groups', { name: 'groups' }, 'groups', null],
    ['trips', { name: 'trips' }, 'trips', null],
    ['trips, opened to plan', { name: 'trips', plan: true }, 'trips', null],
    ['profile', { name: 'profile' }, 'profile', null],
    ['analytics', { name: 'analytics' }, 'home', { name: 'home' }],
    ['premium from Profile', { name: 'premium', from: 'profile' }, 'profile', { name: 'profile' }],
    ['premium from Home', { name: 'premium', from: 'home' }, 'profile', { name: 'home' }],
    ['premium from Analytics', { name: 'premium', from: 'analytics' }, 'profile', { name: 'analytics' }],
    ['premium from the Planner', { name: 'premium', from: 'planner' }, 'profile', { name: 'profile' }],
    ['premium from the estimator', { name: 'premium', from: 'estimate' }, 'profile', { name: 'estimate' }],
    ['admin', { name: 'admin' }, 'profile', { name: 'profile' }],
    ['data sources', { name: 'sources' }, 'profile', { name: 'profile' }],
    ['estimate', { name: 'estimate' }, 'trips', { name: 'trips' }],
    ['settlements, all groups', { name: 'settlements' }, 'home', { name: 'home' }],
    ['settlements, one group from Home', { name: 'settlements', groupId: g }, 'groups', { name: 'home' }],
    ['settlements, from a group', { name: 'settlements', groupId: g, from: 'group' }, 'groups', { name: 'group', groupId: g }],
    ['group', { name: 'group', groupId: g }, 'groups', { name: 'groups' }],
    ['planner', { name: 'planner', groupId: g, tripId: t }, 'trips', { name: 'trips' }],
    ['trip from its group', { name: 'trip', groupId: g, tripId: t }, 'groups', { name: 'group', groupId: g }],
    ['trip from Home', { name: 'trip', groupId: g, tripId: t, from: 'home' }, 'home', { name: 'home' }],
    ['trip from the Planner', { name: 'trip', groupId: g, tripId: t, from: 'planner' }, 'trips', { name: 'planner', groupId: g, tripId: t }],
  ];
  for (const [name, view, tab, back] of cases) {
    it(name, () => {
      expect(activeTabFor(view)).toBe(tab);
      expect(backTargetFor(view)).toEqual(back);
    });
  }

  it('the table covers every view name, and every active tab is a real tab', () => {
    const covered = new Set(cases.map(([, view]) => view.name));
    for (const name of VIEW_NAMES) expect(covered.has(name), name).toBe(true);
    for (const [, view] of cases) expect(['home', 'groups', 'trips', 'profile']).toContain(activeTabFor(view));
  });

  it('returning from the Premium page goes back to the estimator when it was opened from there', () => {
    expect(premiumBackTarget('estimate')).toEqual({ name: 'estimate' });
    expect(premiumBackTarget(undefined)).toEqual({ name: 'profile' });
    expect(premiumBackTarget('trips')).toEqual({ name: 'trips' });
  });
});
