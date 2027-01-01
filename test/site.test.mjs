// Run from the repo root, no install needed: node --test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const root = path.resolve(import.meta.dirname, '..');
const read = (file) => readFileSync(path.join(root, file), 'utf8');
const readPage = (file) => read(file).replace(/<!--.*?-->/gs, '');

// What each clock must show. Typed in from Python's zoneinfo, never computed here.
const EXPECTED = [
  // January and July, then midnight and noon in each zone.
  ['2027-01-15T20:05:09Z', 'Pacific PST 12:05:09', 'Central CST 02:05:09', 'Eastern EST 03:05:09'],
  ['2027-07-15T19:05:09Z', 'Pacific PDT 12:05:09', 'Central CDT 02:05:09', 'Eastern EDT 03:05:09'],
  ['2027-01-15T05:00:00Z', 'Pacific PST 09:00:00', 'Central CST 11:00:00', 'Eastern EST 12:00:00'],
  ['2027-01-15T06:00:00Z', 'Pacific PST 10:00:00', 'Central CST 12:00:00', 'Eastern EST 01:00:00'],
  ['2027-01-15T08:00:00Z', 'Pacific PST 12:00:00', 'Central CST 02:00:00', 'Eastern EST 03:00:00'],
  ['2027-07-15T16:00:00Z', 'Pacific PDT 09:00:00', 'Central CDT 11:00:00', 'Eastern EDT 12:00:00'],
  ['2027-07-15T17:00:00Z', 'Pacific PDT 10:00:00', 'Central CDT 12:00:00', 'Eastern EDT 01:00:00'],
  ['2027-07-15T19:00:00Z', 'Pacific PDT 12:00:00', 'Central CDT 02:00:00', 'Eastern EDT 03:00:00'],
  // Clocks go forward: one second before, and at, each zone's change.
  ['2027-03-14T06:59:59Z', 'Pacific PST 10:59:59', 'Central CST 12:59:59', 'Eastern EST 01:59:59'],
  ['2027-03-14T07:00:00Z', 'Pacific PST 11:00:00', 'Central CST 01:00:00', 'Eastern EDT 03:00:00'],
  ['2027-03-14T07:59:59Z', 'Pacific PST 11:59:59', 'Central CST 01:59:59', 'Eastern EDT 03:59:59'],
  ['2027-03-14T08:00:00Z', 'Pacific PST 12:00:00', 'Central CDT 03:00:00', 'Eastern EDT 04:00:00'],
  ['2027-03-14T09:59:59Z', 'Pacific PST 01:59:59', 'Central CDT 04:59:59', 'Eastern EDT 05:59:59'],
  ['2027-03-14T10:00:00Z', 'Pacific PDT 03:00:00', 'Central CDT 05:00:00', 'Eastern EDT 06:00:00'],
  // Clocks go back.
  ['2027-11-07T05:59:59Z', 'Pacific PDT 10:59:59', 'Central CDT 12:59:59', 'Eastern EDT 01:59:59'],
  ['2027-11-07T06:00:00Z', 'Pacific PDT 11:00:00', 'Central CDT 01:00:00', 'Eastern EST 01:00:00'],
  ['2027-11-07T06:59:59Z', 'Pacific PDT 11:59:59', 'Central CDT 01:59:59', 'Eastern EST 01:59:59'],
  ['2027-11-07T07:00:00Z', 'Pacific PDT 12:00:00', 'Central CST 01:00:00', 'Eastern EST 02:00:00'],
  ['2027-11-07T08:59:59Z', 'Pacific PDT 01:59:59', 'Central CST 02:59:59', 'Eastern EST 03:59:59'],
  ['2027-11-07T09:00:00Z', 'Pacific PST 01:00:00', 'Central CST 03:00:00', 'Eastern EST 04:00:00'],
  // The change dates move from year to year, so 2026 too.
  ['2026-03-08T10:00:00Z', 'Pacific PDT 03:00:00', 'Central CDT 05:00:00', 'Eastern EDT 06:00:00'],
  ['2026-11-01T09:00:00Z', 'Pacific PST 01:00:00', 'Central CST 03:00:00', 'Eastern EST 04:00:00'],
];

const attribute = (tag, name) => tag.match(new RegExp(`\\s${name}="([^"]*)"`, 'i'))?.[1];
const tags = (html, name) => html.match(new RegExp(`<${name}\\b[^>]*>`, 'gi')) ?? [];
const isThirdParty = (url) => /^(https?:)?\/\//i.test(url);

/** Puts the "visitor" in a time zone until the test ends. */
function visitFrom(t, zone, januaryOffset) {
  const before = process.env.TZ;
  t.after(() => {
    if (before === undefined) delete process.env.TZ;
    else process.env.TZ = before;
  });
  process.env.TZ = zone;
  assert.equal(new Date('2027-01-15T12:00:00Z').getTimezoneOffset(), januaryOffset, `${zone} not in effect`);
}

/** The clock blocks as served, as stub elements with only what main.js may use. */
function readClocks(html) {
  const markup =
    /<div[^>]*\sdata-zone="([^"]+)"[^>]*>\s*<h3>(\w+) <span class="zone-abbr">([^<]*)<\/span><\/h3>\s*<div class="digital-clock">([^<]*)<\/div>/g;
  return Array.from(html.matchAll(markup), ([, zone, name, abbreviation, time]) => {
    const parts = { '.zone-abbr': { textContent: abbreviation }, '.digital-clock': { textContent: time } };
    return {
      dataset: { zone },
      querySelector: (selector) => parts[selector] ?? assert.fail(`no ${selector} in a clock`),
      show: () => `${name} ${parts['.zone-abbr'].textContent} ${parts['.digital-clock'].textContent}`,
    };
  });
}

/** Runs index.html's own scripts at a chosen instant. Third-party ones never load, as if blocked. */
function loadPage(instant) {
  let now = Date.parse(instant);
  class PageDate extends Date {
    constructor(...args) {
      super(...(args.length ? args : [now]));
    }
    static now() {
      return now;
    }
  }

  const html = readPage('index.html');
  const timers = [];
  let clocks = [];
  const context = vm.createContext({
    Date: PageDate,
    setInterval: (fn, ms) => timers.push({ fn, ms }),
    document: {
      querySelectorAll: (selector) =>
        selector === '[data-zone]' ? clocks : assert.fail(`the page has no ${selector}`),
    },
  });
  for (const script of html.matchAll(/<script\b[^>]*>/gi)) {
    const src = attribute(script[0], 'src');
    if (!src || isThirdParty(src)) continue;
    clocks = readClocks(html.slice(0, script.index)); // a script sees only the markup above it
    vm.runInContext(read(src), context, { filename: src });
  }

  return {
    timers,
    show: () => clocks.map((clock) => clock.show()),
    jumpTo(later) {
      now = Date.parse(later);
      for (const { fn } of timers) fn();
    },
  };
}

for (const [zone, januaryOffset] of [['America/Los_Angeles', 480], ['UTC', 0], ['Asia/Kolkata', -330]]) {
  test(`clocks and labels are right all year for a visitor in ${zone}`, (t) => {
    visitFrom(t, zone, januaryOffset);
    const shown = EXPECTED.map(([instant]) => [instant, ...loadPage(instant).show()]);
    assert.deepEqual(shown, EXPECTED);
  });
}

test('every second the clocks are read afresh, so they are right after any gap', (t) => {
  visitFrom(t, 'Asia/Kolkata', -330);
  const page = loadPage(EXPECTED[0][0]);
  assert.deepEqual(page.timers.map(({ ms }) => ms), [1000]);
  const shown = EXPECTED.map(([instant]) => {
    page.jumpTo(instant);
    return [instant, ...page.show()];
  });
  assert.deepEqual(shown, EXPECTED);
});

test('without JavaScript the page names the zones and shows no time', () => {
  const html = readPage('index.html');
  const placeholders = readClocks(html).map((clock) => clock.show());
  assert.deepEqual(placeholders, ['Pacific  --:--:--', 'Central  --:--:--', 'Eastern  --:--:--']);
  assert.doesNotMatch(html.replace(/<[^>]*>/g, ' '), /\d{1,2}:\d{2}/);
});

test('the front page depends on no outside script and at most one outside stylesheet', () => {
  const html = readPage('index.html');
  assert.deepEqual(tags(html, 'script').map((tag) => attribute(tag, 'src')), ['main.js']);
  const outside = tags(html, 'link').map((tag) => attribute(tag, 'href')).filter(isThirdParty);
  assert.ok(outside.length <= 1, `outside files: ${outside}`);
  // Overlap needs a browser to see. This only rules out the cause it had.
  assert.doesNotMatch(read('main.css'), /position:\s*(absolute|fixed)/);
});

test('no file is empty, and every image, script and stylesheet is used by a page', () => {
  const files = readdirSync(root, { recursive: true })
    .map((file) => file.replaceAll(path.sep, '/'))
    .filter((file) => !/^(\.|test(\/|$))/.test(file) && statSync(path.join(root, file)).isFile());
  assert.deepEqual(files.filter((file) => statSync(path.join(root, file)).size === 0), [], 'empty files');

  const used = files
    .filter((file) => file.endsWith('.html'))
    .flatMap((page) =>
      tags(readPage(page), '(?:script|link|img)').map((tag) =>
        path.posix.join(path.posix.dirname(page), attribute(tag, 'src') ?? attribute(tag, 'href') ?? ''),
      ),
    );
  const assets = files.filter((file) => /\.(png|jpe?g|gif|svg|ico|webp|css|m?js)$/i.test(file));
  assert.deepEqual(assets.filter((file) => !used.includes(file)), [], 'unused files');
});

test('the front page still links to the three tools, and every local file it names exists', () => {
  const html = readPage('index.html');
  const links = tags(html, 'a').map((tag) => attribute(tag, 'href'));
  for (const tool of ['./launchpad.html', './job_tracker.html', './linklists.html']) {
    assert.ok(links.includes(tool), `no link to ${tool}`);
  }
  const local = tags(html, '(?:a|link|script|img)')
    .map((tag) => attribute(tag, 'href') ?? attribute(tag, 'src'))
    .filter((url) => url && !/^([a-z]+:|\/\/|#)/i.test(url));
  assert.deepEqual(local.filter((url) => !existsSync(path.join(root, url))), [], 'missing files');
});
