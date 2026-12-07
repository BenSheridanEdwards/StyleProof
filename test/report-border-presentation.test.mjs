import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { generateStructuralStyleMapReportForTesting as generateReport } from '../dist/report.js';
import { buildChangeSections } from '../dist/report/change-sections.js';
import { makeMap, pairFixture, rmTmp, writeCapture } from './helpers.mjs';

const surface = 'page@1280';
const panel = 'body > section';
const control = panel + ' > button';
const pseudo = panel + '::before';
const sides = ['top', 'right', 'bottom', 'left'];
const border = (color, drawn = false) =>
  Object.fromEntries(
    sides.flatMap((side) => [
      [`border-${side}-color`, color],
      [`border-${side}-width`, drawn ? '1px' : '0px'],
      [`border-${side}-style`, drawn ? 'solid' : 'none'],
    ]),
  );
const colors = (color) => Object.fromEntries(sides.map((side) => [`border-${side}-color`, color]));
const entry = (tag, style, extra = {}) => ({ tag, cls: tag, style, rect: [10, 10, 80, 40], ...extra });

function report(t, build, narrow) {
  const fixture = pairFixture({ surface, before: build(false), after: build(true) });
  t.after(() => rmTmp(fixture.root));
  if (narrow) {
    writeCapture(fixture.beforeDir, 'page@390', narrow(false));
    writeCapture(fixture.afterDir, 'page@390', narrow(true));
  }
  const { reportMdPath } = generateReport({ ...fixture, layout: 'visual-first' });
  return {
    md: fs.readFileSync(reportMdPath, 'utf8'),
    html: fs.readFileSync(reportMdPath.replace(/\.md$/, '.html'), 'utf8'),
  };
}

test('a border that diverges from text on hover keeps its own change', (t) => {
  const { md } = report(t, (head) => {
    const color = head ? 'blue' : 'red';
    return makeMap({
      elements: { [panel]: entry('section', { color, ...border(color) }) },
      states: { [panel]: { hover: { [panel]: { color: 'green' } } } },
    });
  });
  assert.match(md, /border colour.*red.*blue/i);
  assert.match(md, /border-color.*red.*blue/);
  assert.doesNotMatch(md, /border-color[^\n]*\(follows/);
});

test('an element state with content none still draws its border', (t) => {
  const { md } = report(t, (head) => {
    const color = head ? 'blue' : 'red';
    return makeMap({
      elements: { [control]: entry('button', { color, ...border(color) }) },
      states: {
        [control]: {
          hover: { [control]: { content: 'none', 'border-top-style': 'solid', 'border-top-width': '2px' } },
        },
      },
    });
  });
  assert.match(md, /border colour.*red.*blue/i);
  assert.doesNotMatch(md, /border-color[^\n]*\(follows/);
});

test('responsive grid tracks and a border follower share one change section', (t) => {
  const atWidth = (short, long) => (head) => {
    const color = head ? 'blue' : 'red';
    return makeMap({
      elements: {
        [panel]: entry('section', {
          display: 'grid',
          'grid-template-columns': head ? `${long}px ${short}px` : `${short}px ${long}px`,
          color,
          ...border(color),
        }),
      },
    });
  };
  const { md } = report(t, atWidth(400, 800), atWidth(120, 240));
  assert.match(md, /\*\*1 change to review\*\*[^\n]*1 element\./);
});

test('a default quote pseudo keeps its resting presence in hover rows', (t) => {
  const quote = 'body > q';
  const { md, html } = report(t, (head) =>
    makeMap({
      elements: { [quote]: entry('q', {}) },
      defaults: { 'q::before': { content: 'open-quote', color: 'black' } },
      states: head ? { [quote]: { hover: { [quote + '::before']: { color: 'red' } } } } : {},
    }),
  );
  assert.match(md, /::before color[^\n]*\(state does not change it\)[^\n]*red/);
  assert.match(html, /::before color<\/code>[^\n]*\(state does not change it\)[^\n]*red/);
});

test('grouped hover links retain each drawn starting border colour', (t) => {
  const links = ['body > a:nth-child(1)', 'body > a:nth-child(2)'];
  const { md } = report(t, (head) =>
    makeMap({
      elements: Object.fromEntries(
        links.map((path, index) => [
          path,
          entry('a', border(index ? 'green' : 'red', true), { rect: [10, 10 + index * 60, 80, 40] }),
        ]),
      ),
      states: head ? Object.fromEntries(links.map((path) => [path, { hover: { [path]: colors('blue') } }])) : {},
    }),
  );
  assert.match(md, /border-color.*\x60red\x60.*\x60blue\x60/);
  assert.match(md, /border-color.*\x60green\x60.*\x60blue\x60/);
});

const driven = (labels, head) =>
  makeMap({
    elements: {
      [panel]: entry('section', { ...border('red', true), width: '80px' }),
      ...Object.fromEntries(
        labels.map((label, index) => [index ? 'body > button' : control, entry('button', {}, { text: label })]),
      ),
    },
    states: Object.fromEntries(
      labels.map((_, index) => [
        index ? 'body > button' : control,
        { hover: { [panel]: { ...colors(head ? 'blue' : 'red'), width: head ? '100px' : '80px' } } },
      ]),
    ),
  });

test('folded width appears once for a panel changed by its child control', (t) => {
  const { md, html } = report(t, (head) => driven(['Open'], head));
  assert.equal((md.match(/\x60width\x60.*80px.*100px/g) ?? []).length, 1, 'Markdown width rows');
  assert.equal((html.match(/<code>width<\/code>.*80px.*100px/g) ?? []).length, 1, 'HTML width rows');
});

test('widths with different control names retain both sentences', (t) => {
  const atWidth = (labels) => (head) => {
    const first = driven([labels[0]], head);
    const second = driven([labels[1]], head);
    const other = 'body > section:nth-child(2)';
    const button = other + ' > button';
    return makeMap({
      elements: {
        ...first.elements,
        [other]: { ...second.elements[panel], rect: [10, 80, 80, 40] },
        [button]: second.elements[control],
      },
      states: {
        ...first.states,
        [button]: { hover: { [other]: second.states[control].hover[panel] } },
      },
    });
  };
  const { md } = report(t, atWidth(['Select', 'Select']), atWidth(['Open', 'Close']));
  assert.match(md, /when the Open button is hovered/i);
  assert.match(md, /when the Close button is hovered/i);
});

for (const follower of ['outline-color', 'text-decoration-color']) {
  test(`new hover colour retains the ${follower} follower label`, (t) => {
    const { md } = report(t, (head) =>
      makeMap({
        elements: { [panel]: entry('section', { color: 'black', [follower]: 'black' }) },
        states: head ? { [panel]: { hover: { [panel]: { color: 'blue', [follower]: 'blue' } } } } : {},
      }),
    );
    assert.match(md, new RegExp(`${follower}[^\n]*\\(follows \x60color\x60\\)`));
  });
}

test('a gone focus pseudo does not make its hover border drawn', (t) => {
  const { md } = report(t, (head) =>
    makeMap({
      elements: { [panel]: entry('section', {}, { pseudo: { '::before': { ...border('black'), color: 'black' } } }) },
      states: {
        [panel]: {
          focus: { [pseudo]: Object.fromEntries(Object.keys(border('black')).map((prop) => [prop, '(gone)'])) },
          ...(head ? { hover: { [pseudo]: { color: 'blue', ...colors('blue') } } } : {}),
        },
      },
    }),
  );
  assert.match(md, /border-color[^\n]*\(follows \x60color\x60\)/);
  assert.doesNotMatch(md, /^.*border colour.*when hovered.*$/m);
});

test('a generated hover pseudo keeps the state placeholder for its Before border colour', (t) => {
  const { md } = report(t, (head) =>
    makeMap({
      elements: { [panel]: entry('section', { color: 'black' }) },
      defaults: { section: { color: 'black' }, 'section::before': { content: 'none' } },
      states: head ? { [panel]: { hover: { [pseudo]: { content: '"New"', ...border('red', true) } } } } : {},
    }),
  );
  assert.match(md, /border-color.*\(state does not change it\).*\x60red\x60/);
});

test('a hover-only pseudo does not borrow its host border', (t) => {
  const target = control + '::before';
  const { md, html } = report(t, (head) =>
    makeMap({
      elements: { [control]: entry('button', {}) },
      defaults: {
        button: { 'border-top-style': 'outset', 'border-top-width': '2px' },
        'button::before': { content: 'none' },
      },
      states: {
        [control]: {
          hover: {
            [target]: {
              content: '"Label"',
              color: head ? 'blue' : 'black',
              ...colors(head ? 'blue' : 'black'),
              'border-top-style': 'none',
            },
          },
        },
      },
    }),
  );
  assert.match(md, /border-color[^\n]*\(follows \x60color\x60\)/, 'Markdown labels the undrawn border');
  assert.match(html, /border-color<\/code>[^<]*\(follows /, 'HTML labels the undrawn border');
});

test('hover that generates a black marker retains its colour row', (t) => {
  const { md, html } = report(t, (head) =>
    makeMap({
      elements: { [panel]: entry('section', { display: 'block' }) },
      defaults: { section: { color: 'black' } },
      states: head
        ? { [panel]: { hover: { [panel]: { display: 'list-item' }, [panel + '::marker']: { color: 'black' } } } }
        : {},
    }),
  );
  assert.equal(
    (md.match(/^\| .*::marker color.*\(state does not change it\).*black/gm) ?? []).length,
    1,
    'Markdown marker row',
  );
  assert.equal(
    (html.match(/<tr>[^\n]*?::marker color<\/code>.*?\(state does not change it\).*?black/g) ?? []).length,
    1,
    'HTML marker row',
  );
});

for (const mixed of [false, true]) {
  test(`${mixed ? 'mixed resting and hover' : 'state-only'} rows appear once in Markdown and HTML`, (t) => {
    const { md, html } = report(t, (head) => {
      const map = driven(['Open'], head);
      map.elements[panel].style.color = 'black';
      if (mixed) map.elements[panel].style['background-color'] = head ? 'white' : 'gray';
      map.states[control].hover[panel].color = head ? 'blue' : 'black';
      return map;
    });
    for (const prop of ['color', 'border-color', 'width']) {
      assert.equal(
        md
          .split('\n')
          .filter(
            (line) =>
              line.startsWith('|') &&
              (line.includes('`:hover ' + prop + '`') ||
                (prop === 'width' && line.includes('`width`') && line.includes('100px'))),
          ).length,
        1,
        `Markdown ${prop}`,
      );
      assert.equal(
        html
          .split('<tr>')
          .filter(
            (row) =>
              row.includes(`<code>:hover ${prop}</code>`) ||
              (prop === 'width' && row.includes('<code>width</code>') && row.includes('100px')),
          ).length,
        1,
        `HTML ${prop}`,
      );
    }
  });
}

test('per-side hover rows keep the independent top colour and three followers', (t) => {
  const { md } = report(t, (head) =>
    makeMap({
      elements: { [panel]: entry('section', { color: 'black', ...border('black'), 'border-top-color': 'green' }) },
      states: head
        ? {
            [panel]: {
              hover: {
                [panel]: {
                  color: 'blue',
                  ...colors('blue'),
                  'border-top-color': 'red',
                  'outline-color': 'blue',
                },
              },
            },
          }
        : {},
      defaults: { section: { 'outline-color': 'black' } },
    }),
  );
  assert.match(md, /border-top-color[^\n]*green[^\n]*red/);
  for (const side of ['right', 'bottom', 'left']) assert.match(md, new RegExp(`border-${side}-color[^\n]*follows`));
  assert.match(md, /outline-color[^\n]*follows/);
});

test('an independent hover top border preserves the other three resting follower rows', (t) => {
  const { md } = report(t, (head) => {
    const color = head ? 'blue' : 'red';
    return makeMap({
      elements: { [panel]: entry('section', { color, ...border(color) }) },
      states: { [panel]: { hover: { [panel]: { 'border-top-color': 'green' } } } },
    });
  });
  assert.match(md, /border-top-color[^\n]*red[^\n]*blue/);
  assert.doesNotMatch(md, /border-top-color[^\n]*follows/);
  for (const side of ['right', 'bottom', 'left']) assert.match(md, new RegExp(`border-${side}-color[^\n]*follows`));
});

test('an unchanged hover rule that draws the border keeps its colour in the sentence', (t) => {
  const { md } = report(t, (head) => {
    const color = head ? 'blue' : 'red';
    return makeMap({
      elements: { [panel]: entry('section', { color, ...border(color) }) },
      states: { [panel]: { hover: { [panel]: { 'border-top-style': 'solid', 'border-top-width': '1px' } } } },
    });
  });
  assert.match(md, /border colour.*red.*blue/i);
  assert.doesNotMatch(md, /border-color[^\n]*follows/);
});

test('grouping recoloured elements enumerates state owners once per capture', () => {
  let scans = 0;
  const paths = Array.from({ length: 30 }, (_, i) => `body > button:nth-child(${i + 1})`);
  const capture = (color) =>
    makeMap({
      elements: Object.fromEntries(paths.map((path) => [path, entry('button', { color, ...border(color) })])),
      states: new Proxy(Object.fromEntries(paths.map((path) => [path, { hover: { [path]: { opacity: '0.5' } } }])), {
        ownKeys(states) {
          scans++;
          return Reflect.ownKeys(states);
        },
      }),
    });
  const findings = paths.map((path) => ({
    kind: 'style',
    path,
    props: ['color', ...Object.keys(colors('red'))].map((prop) => ({ prop, before: 'red', after: 'blue' })),
  }));
  const sections = buildChangeSections(findings, [capture('red'), capture('blue')], true);
  assert.equal(sections.length, 1);
  assert.equal(sections[0].paths.length, paths.length);
  assert.equal(scans, 2);
});

test('a pseudo missing from the resting capture keeps its independent CSS row', (t) => {
  const target = control + '::before';
  const { md, html } = report(t, (head) => {
    const color = head ? 'blue' : 'red';
    return makeMap({
      elements: { [control]: entry('button', { color: 'black', ...border('black') }) },
      states: { [control]: { hover: { [target]: { content: '"Label"', color, ...colors(color) } } } },
    });
  });
  assert.match(md, /border-color[^\n]*red[^\n]*blue/);
  assert.match(html, /border-color<\/code>/);
  assert.doesNotMatch(md, /border-color[^\n]*follows/);
});

test('a drawn independent top border leaves its three undrawn follower rows', (t) => {
  const { md } = report(t, (head) => {
    const color = head ? 'blue' : 'red';
    return makeMap({
      elements: {
        [panel]: entry('section', {
          color,
          ...border(color),
          'border-top-style': 'solid',
          'border-top-width': '1px',
          'border-top-color': head ? 'yellow' : 'green',
        }),
      },
    });
  });
  assert.match(md, /border-top-color[^\n]*green[^\n]*yellow/);
  assert.doesNotMatch(md, /border-top-color[^\n]*follows/);
  for (const side of ['right', 'bottom', 'left']) assert.match(md, new RegExp(`border-${side}-color[^\\n]*follows`));
});

test('an asymmetric pseudo keeps the raw state placeholder in its CSS row', (t) => {
  const { md } = report(t, (head) =>
    makeMap({
      elements: {
        [panel]: entry('section', {}, head ? { pseudo: { '::before': { content: '"Label"', color: 'blue' } } } : {}),
      },
      states: { [panel]: { hover: { [pseudo]: head ? { opacity: '0.5' } : { color: 'red' } } } },
    }),
  );
  assert.match(md, /:hover ::before color[^\n]*red[^\n]*\(state no longer changes it\)/);
});

test('a solid resting border with missing width keeps its hover colour change', (t) => {
  const { md } = report(t, (head) => {
    const color = head ? 'blue' : 'red';
    return makeMap({
      elements: { [panel]: entry('section', { 'border-top-style': 'solid' }) },
      states: { [panel]: { hover: { [panel]: { color, ...colors(color) } } } },
    });
  });
  assert.match(md, /border colour.*red.*blue/i);
  assert.doesNotMatch(md, /border-color[^\n]*follows/);
});
