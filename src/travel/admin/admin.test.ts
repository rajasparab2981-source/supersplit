// First paint of the cost data area and its entry point, rendered to a string with the data layer mocked.
import { createElement as h } from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../data', () => {
  const never = () => new Promise(() => {});
  return {
    isAppAdmin: vi.fn(never), adminList: vi.fn(never), adminListAll: vi.fn(never), adminCoverage: vi.fn(never), adminStale: vi.fn(never),
    adminSaveBenchmark: vi.fn(), adminVerifyBenchmark: vi.fn(), adminRetireBenchmark: vi.fn(), adminAddObservation: vi.fn(),
    adminReviewObservation: vi.fn(), adminPublishBenchmark: vi.fn(), adminSaveVisaInfo: vi.fn(), adminVerifyVisaInfo: vi.fn(),
    adminSaveDestination: vi.fn(), adminSaveSource: vi.fn(), adminRefreshRates: vi.fn(), adminReleaseRate: vi.fn(),
    adminVoidRate: vi.fn(), adminImportRows: vi.fn(), adminExport: vi.fn(),
  };
});
vi.mock('../../db/db', () => ({
  DB: {
    getUser: () => ({ email: 'me@example.test' }),
    getProfile: () => ({ display_name: 'Asha Rao', upi_id: 'asha@oksbi' }),
    isStaging: () => false, signOut: async () => {}, updateProfile: async () => {},
  },
}));

import { ProfileView } from '../../views/ProfileView';
import { ErrorBoundary } from '../ErrorBoundary';
import { ADMIN_SECTIONS, AdminView } from './AdminView';
import { Destinations } from './Destinations';
import { Figures } from './Figures';
import { History } from './History';
import { ImportExport } from './ImportExport';
import { Overview } from './Overview';
import { Rates } from './Rates';
import { Readings } from './Readings';
import { Sources } from './Sources';
import { Visa } from './Visa';

const noop = () => {};
const strip = (s: string) => s.split('<!-- -->').join('');
const lookups = {
  destinations: [{ id: 'd1', slug: 'testville', name: 'Testville', active: true, currency_code: 'XTS' }],
  sources: [{ id: 's1', slug: 'test-source', name: 'Test Source', source_type: 'official', commercial_use_allowed: true }],
};

describe('Profile entry point', () => {
  it('does not show the cost data row before the admin check has said yes', () => {
    const html = renderToString(h(ProfileView as never, { plan: null, toast: noop, onOpenPlan: noop, onOpenAdmin: noop }));
    expect(html).toContain('Privacy Policy');
    expect(html).not.toContain('Cost data');
  });
});

describe('AdminView', () => {
  it('paints every section chip first, with Overview selected, before any data arrives', () => {
    const html = strip(renderToString(h(AdminView as never, { toast: noop })));
    for (const label of ['Overview', 'Figures', 'Readings', 'Visa', 'Destinations', 'Sources', 'Rates', 'Import / export', 'History']) {
      expect(html, label).toContain(`>${label}</button>`);
    }
    expect(ADMIN_SECTIONS).toHaveLength(9);
    expect(html.match(/aria-selected="true"/g)?.length).toBe(1);
    expect(html).toContain('aria-busy="true"');
    // Nothing internal, and no jargon, on the first paint.
    for (const word of ['RPC', 'jsonb', 'benchmark', 'uuid']) expect(html.toLowerCase()).not.toContain(word.toLowerCase());
  });
});

describe('each section paints its waiting state without a fault', () => {
  const cases: [string, unknown, Record<string, unknown>, string][] = [
    ['Overview', Overview, { onGo: noop }, 'aria-busy="true"'],
    ['Figures', Figures, { toast: noop, lookups, initial: { status: 'needs_review' } }, 'Add a figure'],
    ['Readings', Readings, { toast: noop, lookups }, 'Add a reading'],
    ['Visa', Visa, { toast: noop, lookups }, 'Add an entry'],
    ['Destinations', Destinations, { toast: noop, onChanged: noop }, 'Add a place'],
    ['Sources', Sources, { toast: noop, onChanged: noop }, 'Add a source'],
    ['Rates', Rates, { toast: noop }, 'Refresh now'],
    ['Import / export', ImportExport, { toast: noop, onChanged: noop }, 'All or nothing.'],
    ['History', History, { lookups }, 'Changes to figures'],
  ];
  for (const [name, component, props, expected] of cases) {
    it(name, () => {
      const html = strip(renderToString(h(component as never, props)));
      expect(html).toContain(expected);
      expect(html).not.toMatch(/\b(RPC|jsonb)\b/);
    });
  }

  it('Figures starts from the filters handed over by Overview', () => {
    const html = strip(renderToString(h(Figures as never, { toast: noop, lookups, initial: { destination: 'd1', status: 'needs_review' } })));
    expect(html).toMatch(/<option value="d1" selected="">Testville<\/option>/);
    expect(html).toMatch(/<option value="needs_review" selected="">Held for review<\/option>/);
  });

  it('Import / export offers the ten kinds of data file', () => {
    const html = renderToString(h(ImportExport as never, { toast: noop, onChanged: noop }));
    expect(html.match(/<option /g)?.length).toBe(10);
    expect(html).toContain('accept=".csv,text/csv"');
  });
});

describe('ErrorBoundary', () => {
  it('shows its children while nothing is wrong', () => {
    expect(renderToString(h(ErrorBoundary as never, { onBack: noop }, h('p', null, 'all good')))).toContain('all good');
  });

  it('switches to a calm message with a way back after a fault', () => {
    expect(ErrorBoundary.getDerivedStateFromError()).toEqual({ failed: true });
    const boundary = new ErrorBoundary({ onBack: noop, children: null });
    boundary.state = { failed: true };
    const html = renderToString(boundary.render() as never);
    expect(html).toContain('This page hit a problem');
    expect(html).toContain('Go back');
  });
});
