# Outside trials

The aim is to learn where a team that did not build StyleProof gets stuck, and whether they come back. Run five. The
measure is in the [North Star](NORTH_STAR.md#a-reviewer-comes-back): a second pull request decided with the report
within 14 days.

## Who to ask

Look for a team that is about to do a CSS refactor: a Tailwind move or major upgrade, a design-system swap, or a CSS
clean-up. Prefer one app on GitHub Actions with fewer than 50 pages or stories. Include at least one monorepo and one
Storybook, because those had the most setup faults.

## What to send

> I'm looking for five teams to try StyleProof on a real CSS refactor. It compares computed styles before and after, and
> tells you exactly what changed. I'd like to watch you install it for 45 minutes. I won't help unless you're stuck for
> five minutes, because where you get stuck is what I need to learn. It's free and MIT licensed.

## The session

1. Give them the README and nothing else. Ask them to think aloud.
2. Start a clock. Write down each stop: what they saw, what they expected, and how long it took.
3. Help only after five minutes stuck, and record that you helped.
4. Stop at the first report on a real pull request, or at 45 minutes.
5. Ask: "What does this report tell you to do?" Do not correct the answer. Write it down.
6. Ask permission before you record anything that names the team or the project. Keep those notes out of this repository.

## What to record

| Field                                  | Team 1 | Team 2 | Team 3 | Team 4 | Team 5 |
| -------------------------------------- | ------ | ------ | ------ | ------ | ------ |
| Date and StyleProof version            |        |        |        |        |        |
| Project type (app, monorepo, Storybook) |        |        |        |        |        |
| Minutes to the first report            |        |        |        |        |        |
| First point where they needed help     |        |        |        |        |        |
| Read the first result correctly?       |        |        |        |        |        |
| False alarms                           |        |        |        |        |        |
| Second pull request within 14 days?    |        |        |        |        |        |

Do not count downloads, stars or automatic comments.

## After each session

Fix the first point where they got stuck before the next session. After 14 days, check whether they used the report on
a second pull request, and ask why or why not. After five teams, apply the exit test in
[ADR 0012](../.agents/decisions/0012-feature-freeze.md#exit-test).
