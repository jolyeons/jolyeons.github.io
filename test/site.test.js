// Checks for the static site. No dependencies: run with `npm test`.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join, posix } from 'node:path';
import { describe, test } from 'node:test';

const ROOT = join(import.meta.dirname, '..');

// ---- What the site should contain ----

// Every link on index.html. Add a URL here when the page gains a link.
const ALLOWED_LINKS = [
  'https://github.com/jolyeons',
  'https://github.com/jolyeons/mini-agent-harness',
  'https://github.com/jolyeons/jolyeons.github.io',
];

const PLACEHOLDERS = [
  /lorem/i,
  /\btodo\b/i,
  /coming soon/i,
  /MyGithubSite/i,
  /this is a description/i,
];

const MIN_CONTRAST = 4.5; // WCAG AA, normal text

// ---- File helpers ----

const trackedFiles = () =>
  execFileSync('git', ['ls-files', '-z'], { cwd: ROOT, encoding: 'utf8' })
    .split('\0')
    .filter(Boolean);

function read(file) {
  assert.ok(existsSync(join(ROOT, file)), `${file} does not exist`);
  return readFileSync(join(ROOT, file), 'utf8');
}

// ---- HTML helpers (enough for hand-written pages, not a general parser) ----

// Opening tags as { name, attrs }, ignoring comments and script/style bodies.
function parseTags(html) {
  const markup = html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/(<(script|style)\b[^>]*>)[\s\S]*?<\/\2\s*>/gi, '$1');
  return [...markup.matchAll(/<([a-z][\w-]*)((?:"[^"]*"|'[^']*'|[^"'>])*)>/gi)].map(
    ([, name, rest]) => ({ name: name.toLowerCase(), attrs: parseAttrs(rest) }),
  );
}

function parseAttrs(text) {
  const attrs = {};
  for (const [, name, dq, sq, bare] of text.matchAll(
    /([^\s=/"'>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g,
  )) {
    attrs[name.toLowerCase()] ??= (dq ?? sq ?? bare ?? '').trim();
  }
  return attrs;
}

const named = (tags, name) => tags.filter((tag) => tag.name === name);
const hasRel = (tag, rel) => (tag.attrs.rel ?? '').toLowerCase().split(/\s+/).includes(rel);
const titleOf = (html) => html.match(/<title>([\s\S]*?)<\/title>/i)?.[1].trim() ?? '';
const metaContent = (tags, name) =>
  named(tags, 'meta').find((tag) => tag.attrs.name?.toLowerCase() === name)?.attrs.content ?? '';

// URLs the browser fetches with the page (not where its links lead).
const resourcesOf = (tags) =>
  tags
    .flatMap(({ name, attrs }) => [attrs.src, name === 'link' ? attrs.href : undefined])
    .filter((url) => url !== undefined);

const isExternal = (url) => /^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(url);
const isRelative = (url) => url !== '' && !isExternal(url) && !url.startsWith('/');
const localPath = (url) => posix.normalize(url.replace(/[?#].*$/, '').replace(/^\//, ''));

const missingResources = (tags, files) =>
  resourcesOf(tags).filter((url) => !isExternal(url) && !files.includes(localPath(url)));

const inlineHandlers = (tags) =>
  tags.flatMap(({ name, attrs }) =>
    Object.keys(attrs)
      .filter((attr) => /^on[a-z]/.test(attr))
      .map((attr) => `<${name} ${attr}>`),
  );

function headingProblems(tags) {
  const levels = tags.filter(({ name }) => /^h[1-6]$/.test(name)).map(({ name }) => +name[1]);
  const problems = [];
  const h1Count = levels.filter((level) => level === 1).length;
  if (h1Count !== 1) problems.push(`expected one h1, found ${h1Count}`);
  levels.forEach((level, i) => {
    const previous = levels[i - 1] ?? 0;
    if (level > previous + 1) problems.push(`h${level} follows ${previous ? `h${previous}` : 'nothing'}`);
  });
  return problems;
}

const unprotectedThirdParty = (tags) =>
  tags
    .filter((tag) => tag.name === 'script' || (tag.name === 'link' && hasRel(tag, 'stylesheet')))
    .filter(({ attrs }) => isExternal(attrs.src ?? attrs.href ?? ''))
    .filter(({ attrs }) => !attrs.integrity || attrs.crossorigin === undefined)
    .map(({ attrs }) => attrs.src ?? attrs.href);

const matches = (text, patterns) => patterns.filter((pattern) => pattern.test(text)).map(String);

// ---- CSS helpers ----

const stripCssComments = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '');

// Flat list of { media, selector, body } in source order.
function parseRules(css, media = '') {
  const text = stripCssComments(css);
  const rules = [];
  let start = 0;
  while (true) {
    const open = text.indexOf('{', start);
    if (open === -1) return rules;
    let end = open + 1;
    for (let depth = 1; depth > 0 && end < text.length; end++) {
      if (text[end] === '{') depth++;
      if (text[end] === '}') depth--;
    }
    const selector = text.slice(start, open).split(';').pop().trim();
    const body = text.slice(open + 1, end - 1);
    if (selector.startsWith('@media')) rules.push(...parseRules(body, selector));
    else rules.push({ media, selector, body });
    start = end;
  }
}

const isDark = (media) => /^@media\s*\(\s*prefers-color-scheme\s*:\s*dark\s*\)$/i.test(media);

// Custom properties set on :root by the rules whose @media passes the filter.
function rootProperties(css, mediaFilter) {
  const properties = {};
  for (const { media, selector, body } of parseRules(css)) {
    if (!mediaFilter(media) || !selector.split(',').some((s) => s.trim() === ':root')) continue;
    for (const [, name, value] of body.matchAll(/(--[\w-]+)\s*:\s*([^;]+)/g)) {
      properties[name] = value.trim();
    }
  }
  return properties;
}

function luminance(hex) {
  assert.match(hex ?? '', /^#(?:[\da-f]{3}|[\da-f]{6})$/i, `expected a #rgb or #rrggbb colour, got ${hex}`);
  const digits = hex.length === 4 ? [...hex.slice(1)].map((c) => c + c) : hex.slice(1).match(/../g);
  const [r, g, b] = digits
    .map((pair) => parseInt(pair, 16) / 255)
    .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a, b) {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

const lowContrast = (colours) =>
  ['--text', '--muted', '--link']
    .map((name) => [name, contrast(colours[name], colours['--bg'])])
    .filter(([, ratio]) => ratio < MIN_CONTRAST)
    .map(([name, ratio]) => `${name} on --bg is ${ratio.toFixed(2)}:1`);

const externalCssLoads = (css) => {
  const text = stripCssComments(css);
  const urls = [...text.matchAll(/url\(\s*["']?([^"')]*)/gi)].map(([, url]) => url.trim());
  return [
    ...(text.match(/@import[^;]*/gi) ?? []),
    ...urls.filter((url) => isExternal(url) && !/^data:/i.test(url)),
  ];
};

const removesUnderline = (css) => /text-decoration(?:-line)?\s*:[^;}]*\bnone\b/i.test(stripCssComments(css));

// ---- Workflow helper ----

// Text of one top-level YAML key: its own line plus the indented lines below.
function yamlSection(yaml, key) {
  const lines = yaml.split('\n').map((line) => line.replace(/(^|\s)#.*$/, '').trimEnd());
  const start = lines.findIndex((line) => line.startsWith(`${key}:`));
  if (start === -1) return '';
  const length = lines.slice(start + 1).findIndex((line) => /^\S/.test(line));
  return lines.slice(start, length === -1 ? undefined : start + 1 + length).join('\n').trim();
}

// ---- Tests ----

describe('repository', () => {
  test('has no empty or missing files', () => {
    const bad = trackedFiles().filter(
      (file) => !existsSync(join(ROOT, file)) || statSync(join(ROOT, file)).size === 0,
    );
    assert.deepEqual(bad, [], 'these files are empty or missing');
  });

  test('package.json is private, runs node --test and has no dependencies', () => {
    const pkg = JSON.parse(read('package.json'));
    assert.equal(pkg.private, true);
    assert.equal(pkg.type, 'module');
    assert.equal(pkg.engines?.node, '>=22');
    assert.equal(pkg.scripts?.test, 'node --test');
    assert.deepEqual(Object.keys(pkg).filter((key) => /dependencies/i.test(key)), []);
  });

  test('workflow runs npm test on push and pull_request, read-only', () => {
    const yaml = read('.github/workflows/test.yml');
    const triggers = yamlSection(yaml, 'on');
    assert.match(triggers, /\bpush\b/, 'no push trigger');
    assert.match(triggers, /\bpull_request\b/, 'no pull_request trigger');
    assert.match(
      yamlSection(yaml, 'permissions'),
      /^permissions:\s*contents:\s*read$/,
      'permissions must be exactly contents: read',
    );
    assert.equal(yaml.match(/^\s*permissions:/gm)?.length, 1, 'a job must not override permissions');
    assert.match(yaml, /run: npm test\b/);
    assert.doesNotMatch(yaml, /npm (?:ci|install)\b/, 'there is nothing to install');
  });
});

for (const page of ['index.html', 'clocks.html']) {
  describe(`${page} basics`, () => {
    test('has doctype, language, charset and viewport', () => {
      const html = read(page);
      const tags = parseTags(html);
      assert.match(html, /^\s*<!doctype html>/i, 'must start with <!doctype html>');
      assert.equal(named(tags, 'html')[0]?.attrs.lang, 'en', '<html> needs lang="en"');
      assert.ok(
        named(tags, 'meta').some((tag) => tag.attrs.charset?.toLowerCase() === 'utf-8'),
        'needs <meta charset="utf-8">',
      );
      assert.match(metaContent(tags, 'viewport'), /width=device-width/, 'needs a viewport meta tag');
    });

    test('has a title and description', () => {
      const html = read(page);
      assert.notEqual(titleOf(html), '', 'title is empty or missing');
      assert.notEqual(metaContent(parseTags(html), 'description'), '', 'description is empty or missing');
    });

    test('links the favicon', () => {
      const icon = named(parseTags(read(page)), 'link').find((tag) => hasRel(tag, 'icon'));
      assert.ok(icon, 'no <link rel="icon">');
      assert.equal(localPath(icon.attrs.href ?? ''), 'favicon.png');
    });

    test('uses only local files that are tracked', () => {
      assert.deepEqual(
        missingResources(parseTags(read(page)), trackedFiles()),
        [],
        'these resources are not tracked in git',
      );
    });

    test('has no placeholder text', () => {
      assert.deepEqual(matches(read(page), PLACEHOLDERS), [], 'placeholder text found');
    });
  });
}

describe('index.html', () => {
  const tags = () => parseTags(read('index.html'));

  test('has the exact title', () => {
    assert.equal(titleOf(read('index.html')), 'Joe (jolyeons)');
  });

  test('has no scripts, inline handlers, inline styles, iframes or forms', () => {
    const found = tags();
    const banned = found
      .filter(({ name }) => ['script', 'style', 'iframe', 'form'].includes(name))
      .map(({ name }) => `<${name}>`);
    const styled = found.filter(({ attrs }) => 'style' in attrs).map(({ name }) => `<${name} style>`);
    assert.deepEqual([...banned, ...inlineHandlers(found), ...styled], [], 'not allowed on this page');
  });

  test('loads only relative resources, including site.css', () => {
    const resources = resourcesOf(tags());
    assert.deepEqual(resources.filter((url) => !isRelative(url)), [], 'these resources are not relative');
    assert.ok(resources.map(localPath).includes('site.css'), 'site.css is not linked');
  });

  test('links to exactly the allowed URLs', () => {
    const hrefs = named(tags(), 'a').flatMap(({ attrs }) => attrs.href ?? []);
    assert.deepEqual([...new Set(hrefs)].sort(), [...ALLOWED_LINKS].sort(), 'links differ from ALLOWED_LINKS');
  });

  test('has one h1 and no skipped heading levels', () => {
    assert.deepEqual(headingProblems(tags()), []);
  });

  test('has exactly one header, main and footer', () => {
    const count = (name) => named(tags(), name).length;
    assert.deepEqual(
      { header: count('header'), main: count('main'), footer: count('footer') },
      { header: 1, main: 1, footer: 1 },
    );
  });
});

describe('site.css', () => {
  const css = () => read('site.css');
  const names = ['--bg', '--text', '--muted', '--link'];

  test('loads nothing from another host', () => {
    assert.deepEqual(externalCssLoads(css()), [], '@import or external url() found');
  });

  test('has readable contrast in the light theme', () => {
    const light = rootProperties(css(), (media) => media === '');
    assert.deepEqual(names.filter((name) => !(name in light)), [], 'missing from :root');
    assert.deepEqual(lowContrast(light), [], `contrast must be at least ${MIN_CONTRAST}:1`);
  });

  test('has readable contrast in the dark theme', () => {
    const overrides = rootProperties(css(), isDark);
    assert.deepEqual(names.filter((name) => !(name in overrides)), [], 'not overridden in the dark :root');
    // Apply the rules in source order, so a later light rule that wins is caught.
    const dark = rootProperties(css(), (media) => media === '' || isDark(media));
    assert.deepEqual(dark, { ...dark, ...overrides }, 'a later :root rule undoes the dark colours');
    assert.deepEqual(lowContrast(dark), [], `contrast must be at least ${MIN_CONTRAST}:1`);
  });

  test('styles :focus-visible', () => {
    assert.ok(parseRules(css()).some(({ selector }) => selector.includes(':focus-visible')));
  });

  // Applies to the whole file, because any class could end up on a link.
  test('keeps links underlined', () => {
    assert.ok(!removesUnderline(css()), 'text-decoration: none found');
  });
});

describe('clocks.html', () => {
  const tags = () => parseTags(read('clocks.html'));

  test('has the three clock elements', () => {
    const ids = tags().map(({ attrs }) => attrs.id);
    for (const id of ['pstclock', 'cstclock', 'estclock']) {
      assert.equal(ids.filter((found) => found === id).length, 1, `expected one element with id ${id}`);
    }
  });

  test('loads the clock script', () => {
    const sources = named(tags(), 'script').map((tag) => tag.attrs.src ?? '');
    assert.ok(sources.some((src) => localPath(src) === 'main.js'), 'clocks.html does not load main.js');
  });

  test('links back to the home page', () => {
    const hrefs = named(tags(), 'a').map(({ attrs }) => attrs.href);
    assert.ok(
      hrefs.some((href) => ['index.html', './index.html', './'].includes(href)),
      'no link to index.html or ./',
    );
  });

  test('has no leftover date picker or debug references', () => {
    assert.deepEqual(matches(read('clocks.html'), [/daterangepicker/i, /\bmoment/i, /debug|\bdbg\b/i]), []);
  });

  test('protects third-party scripts and stylesheets', () => {
    assert.deepEqual(unprotectedThirdParty(tags()), [], 'these need integrity and crossorigin');
  });
});

// The checks above are only useful if the helpers can fail.
describe('helpers detect violations', () => {
  test('parseTags', () => {
    const tags = parseTags(`<!-- <b> --><script>"<i>"</script><a title="x > y" HREF='./' hidden>`);
    assert.deepEqual(tags, [
      { name: 'script', attrs: {} },
      { name: 'a', attrs: { title: 'x > y', href: './', hidden: '' } },
    ]);
    assert.deepEqual(inlineHandlers(parseTags('<p onclick="x()">')), ['<p onclick>']);
  });

  test('headings', () => {
    assert.deepEqual(headingProblems(parseTags('<h1><h2><h3><h2>')), []);
    assert.deepEqual(headingProblems(parseTags('<h1><h3>')), ['h3 follows h1']);
    assert.deepEqual(headingProblems(parseTags('<h1><h1>')), ['expected one h1, found 2']);
    assert.deepEqual(headingProblems([]), ['expected one h1, found 0']);
  });

  test('resources', () => {
    const tags = parseTags('<img src="gone.png"><link href="./site.css?v=1"><script src="//cdn.example/x.js">');
    assert.deepEqual(missingResources(tags, ['site.css']), ['gone.png']);
    assert.deepEqual(resourcesOf(tags).filter((url) => !isRelative(url)), ['//cdn.example/x.js']);
    assert.deepEqual(unprotectedThirdParty(tags), ['//cdn.example/x.js']);
    const safe = '<script src="https://cdn.example/x.js" integrity="sha384-x" crossorigin>';
    assert.deepEqual(unprotectedThirdParty(parseTags(safe)), []);
  });

  test('contrast', () => {
    assert.equal(contrast('#000', '#ffffff').toFixed(2), '21.00');
    assert.ok(contrast('#767676', '#fff') >= MIN_CONTRAST);
    assert.ok(contrast('#777777', '#fff') < MIN_CONTRAST);
    const colours = { '--bg': '#fff', '--text': '#000', '--muted': '#777', '--link': '#00f' };
    assert.deepEqual(lowContrast(colours), ['--muted on --bg is 4.48:1']);
    assert.throws(() => contrast('red', '#fff'), /expected a #rgb/);
    assert.throws(() => contrast(undefined, '#fff'), /expected a #rgb/);
  });

  test('theme parsing', () => {
    const css = `/* :root { --bg: #111 } */
      :root { --bg: #fff; --text: #000 }
      @media (prefers-color-scheme: dark) { :root { --bg: #000; } }
      @media print { :root { --bg: #ccc } }`;
    assert.deepEqual(rootProperties(css, (media) => media === ''), { '--bg': '#fff', '--text': '#000' });
    assert.deepEqual(rootProperties(css, isDark), { '--bg': '#000' });
  });

  test('CSS loads and underlines', () => {
    const css = '@import "a.css"; b { background: url("https://cdn.example/b.png") } i { background: url(c.png) }';
    assert.deepEqual(externalCssLoads(css), ['@import "a.css"', 'https://cdn.example/b.png']);
    assert.ok(removesUnderline('a { text-decoration: none }'));
    assert.ok(!removesUnderline('a { text-decoration: underline }'));
  });

  test('placeholders', () => {
    assert.equal(matches('Lorem ipsum. TODO: write this. Coming soon', PLACEHOLDERS).length, 3);
    assert.deepEqual(matches('A finished page', PLACEHOLDERS), []);
  });

  test('yamlSection', () => {
    const yaml = 'on:\n  push: # main\npermissions:\n  contents: write\njobs:\n  x: 1\n';
    assert.equal(yamlSection(yaml, 'on'), 'on:\n  push:');
    assert.equal(yamlSection(yaml, 'permissions'), 'permissions:\n  contents: write');
    assert.equal(yamlSection(yaml, 'missing'), '');
  });
});
