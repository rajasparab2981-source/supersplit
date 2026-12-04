/// <reference types="node" />
// The "Data sources and licences" screen opened from Profile: its list must
// match the source registry, respect each source's link policy, and name the
// two libraries whose licence notices live in THIRD_PARTY_NOTICES.md.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement as h } from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { csvToObjects } from '../../scripts/travel/build-load-sql.mjs';
import { buildSourcesListTs } from '../../scripts/travel/build-sources-list.mjs';
import { SourcesListScreen } from './SourcesListScreen';
import { SOURCES_LIST } from './sourcesList';

const REPO = join(__dirname, '..', '..');
const read = (...parts: string[]) => readFileSync(join(REPO, ...parts), 'utf8');
const unix = (s: string) => s.replace(/\r\n/g, '\n');
const csvText = read('supabase', 'data', 'travel', 'sources.csv');
const registry = csvToObjects(csvText, 'sources.csv').rows as Record<string, string>[];
const html = renderToString(h(SourcesListScreen as never, { onBack: () => {} })).split('<!-- -->').join('');
const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#x27;');

describe('the static list of data sources', () => {
  it('is exactly what the script makes from sources.csv (run scripts/travel/build-sources-list.mjs after changing the registry)', () => {
    expect(unix(read('src', 'travel', 'sourcesList.ts'))).toBe(unix(buildSourcesListTs(csvText)));
  });

  it('lists every source SplitPro may use, and none it may not', () => {
    const usable = registry.filter((r) => r.commercial_use_allowed === 'true');
    expect(usable.length).toBeGreaterThan(0);
    expect(SOURCES_LIST.map((s) => s.slug)).toEqual(usable.map((r) => r.slug));
    for (const r of registry.filter((x) => x.commercial_use_allowed !== 'true')) {
      expect(SOURCES_LIST.some((s) => s.slug === r.slug), r.slug).toBe(false);
      expect(html).not.toContain(escapeHtml(r.name!));
    }
  });

  it('a name_only source carries no link, and every link is https', () => {
    const nameOnly = registry.filter((r) => r.link_policy === 'name_only' && r.commercial_use_allowed === 'true');
    expect(nameOnly.length).toBeGreaterThan(0);
    for (const r of nameOnly) {
      expect(SOURCES_LIST.find((s) => s.slug === r.slug)!.url, r.slug).toBeNull();
      if (r.url) expect(html, r.slug).not.toContain(r.url);
    }
    for (const s of SOURCES_LIST) if (s.url !== null) expect(s.url).toMatch(/^https:\/\/\S+$/);
  });

  it('every credit line a source asks for appears on the screen', () => {
    const withCredit = registry.filter((r) => r.commercial_use_allowed === 'true' && r.attribution_text);
    expect(withCredit.length).toBeGreaterThan(5);
    for (const r of withCredit) expect(html, r.slug).toContain(escapeHtml(r.attribution_text!));
  });

  it('links open in a new tab and tell the other site nothing about the app', () => {
    const links = html.match(/<a [^>]*>/g) ?? [];
    expect(links.length).toBe(SOURCES_LIST.filter((s) => s.url !== null).length);
    for (const a of links) {
      expect(a).toContain('href="https://');
      expect(a).toContain('target="_blank"');
      expect(a).toContain('rel="noopener noreferrer"');
    }
  });

  it('names Unicode CLDR and python-holidays, whose notices are in THIRD_PARTY_NOTICES.md', () => {
    const notices = read('THIRD_PARTY_NOTICES.md');
    expect(notices).toContain('Unicode CLDR');
    expect(notices).toContain('python-holidays');
    expect(notices).toContain('MIT');
    expect(html).toContain('Unicode CLDR');
    expect(html).toContain('Unicode License v3');
    expect(html).toContain('python-holidays');
    expect(html).toContain('MIT licence');
    expect(html).toContain('THIRD_PARTY_NOTICES.md');
  });
});
