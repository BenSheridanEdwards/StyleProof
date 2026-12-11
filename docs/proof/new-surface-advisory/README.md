# A pull request that adds one page, in advisory mode

`advisory-new-page.png` is the real `report.html` from the report artifact of a hosted run of the
StyleProof Action, unedited, opened in Chromium at 1100 px wide (light scheme) and captured as a
full page. The run was a pull request in a private test repository holding a small public sample
site (three static pages). It added one page, `seasons.html`, its nav link on the
home page (so the default crawl finds it) and its Vite build entry, and nothing else.

The install was the default one (`npx styleproof setup`, no flags: one-job workflow, artifact
storage, advisory mode, a crawl with no `expected` list), with the package packed from this
branch's commit `7ac989d` and the Action pinned to the same commit.

The job passed: `✓ determinism proven — base self-checked, head replayed`, trust state
`STYLE_REVIEW_REQUIRED`. The same pull request on `main` (`0eabc4a`) failed with
`determinism NOT proven — base self-checked, head unproven` and `CERTIFICATION_FAILED`, and its
report looked the same: the change is in the verdict and the job result, not in the report.
