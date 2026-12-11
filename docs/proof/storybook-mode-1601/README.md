# Storybook mode proof (#1601)

Two Chromium screenshots (1280 by 900, light theme) of the `report.html` StyleProof wrote for a
real run on a sample Storybook: the fixture project in `test/fixtures/storybook/project`, built
with Storybook 11.0.4, React 19 and Vite 8, set up with this branch's `styleproof-init --storybook`
(the three broken stories excluded). The change makes the primary button's background red
(`src/fixture.css`).

- `report-change.png`: the summary, "1 change to review on 4 pages at 1280px wide: 3 elements,
  1 changed CSS rule", and the change section on the 4 stories that render a primary button,
  `größe-кнопка--default` among them.
- `report-css.png`: the same section further down, with "Show the CSS" open.

Commands, in the sample project: `npx styleproof capture --dir base`, the colour change committed,
`npx styleproof capture --dir head`, then
`npx styleproof report .styleproof/maps/base .styleproof/maps/head --out report --expected-before-sha <base> --expected-after-sha <head>`.
