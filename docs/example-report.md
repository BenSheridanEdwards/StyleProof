# An example report

This is the pull request comment StyleProof posts by default. The pull request changed one button's padding
and background colour, and one link's hover, focus, and active colours. The [guide](guide.md#what-the-report-tells-you)
walks through it.

<details>
<summary>How this example was made: a real run, not a mockup</summary>

`scripts/live-readme-report.mjs` captures `example/demo/index.html` in Chromium twice, injecting a
fixed CSS change between the captures, then renders the report with default options and the PR comment
it would post. The block is that comment, with two edits for this page: crop links repointed at
`docs/readme/live-report/crops/` so the images show here, and `report.json` left out of the committed
bundle. Every finding, value, and crop is what the run produced. Both sides of each interaction-state
crop are in that state.

</details>

<!-- styleproof-report -->

## 🗺️ StyleProof report

**2 changes to review** on `demo-button` at 900px wide: 2 elements.

### Docs link

On the Docs link, the text colour changes from `#a5f3fc` to `#fca5a5` when hovered, the outline colour changes from `#5eead4` to `#fca5a5` when focused, and the text colour changes from `#2dd4bf` to `#f87171` when pressed. At rest it looks the same.

<img src="readme/live-report/crops/demo-button-900-3-1-where.png" width="320" alt="Where on demo-button @ 900: Docs link highlighted"><br><sub>Where: Docs link on demo-button @ 900</sub>

**While hovered**

| Before                                                                                                                   | After                                                                                                                  |
| ------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------- |
| <img src="readme/live-report/crops/demo-button-900-1-before.png" width="340" alt="Before: the docs link in :hover"> | <img src="readme/live-report/crops/demo-button-900-1-after.png" width="340" alt="After: the docs link in :hover"> |

**While focused**

| Before                                                                                                                   | After                                                                                                                  |
| ------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------- |
| <img src="readme/live-report/crops/demo-button-900-2-before.png" width="340" alt="Before: the docs link in :focus"> | <img src="readme/live-report/crops/demo-button-900-2-after.png" width="340" alt="After: the docs link in :focus"> |

**While pressed**

| Before                                                                                                                    | After                                                                                                                   |
| ------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| <img src="readme/live-report/crops/demo-button-900-3-before.png" width="340" alt="Before: the docs link in :active"> | <img src="readme/live-report/crops/demo-button-900-3-after.png" width="340" alt="After: the docs link in :active"> |

<details>
<summary>Show the CSS</summary>

**`a.link`**

| Property                                              | Before               | After                |
| ----------------------------------------------------- | -------------------- | -------------------- |
| `:hover color`                                        | `rgb(165, 243, 252)` | `rgb(252, 165, 165)` |
| `:focus outline-color`                                | `rgb(94, 234, 212)`  | `rgb(252, 165, 165)` |
| `:active color`                                       | `rgb(45, 212, 191)`  | `rgb(248, 113, 113)` |
| `:hover caret-color` (follows `color`)                | `rgb(165, 243, 252)` | `rgb(252, 165, 165)` |
| `:hover outline-color` (follows `color`)              | `rgb(165, 243, 252)` | `rgb(252, 165, 165)` |
| `:hover column-rule-color` (follows `color`)          | `rgb(165, 243, 252)` | `rgb(252, 165, 165)` |
| `:hover row-rule-color` (follows `color`)             | `rgb(165, 243, 252)` | `rgb(252, 165, 165)` |
| `:hover text-decoration-color` (follows `color`)      | `rgb(165, 243, 252)` | `rgb(252, 165, 165)` |
| `:hover text-emphasis-color` (follows `color`)        | `rgb(165, 243, 252)` | `rgb(252, 165, 165)` |
| `:hover -webkit-text-fill-color` (follows `color`)    | `rgb(165, 243, 252)` | `rgb(252, 165, 165)` |
| `:hover -webkit-text-stroke-color` (follows `color`)  | `rgb(165, 243, 252)` | `rgb(252, 165, 165)` |
| `:active caret-color` (follows `color`)               | `rgb(45, 212, 191)`  | `rgb(248, 113, 113)` |
| `:active outline-color` (follows `color`)             | `rgb(45, 212, 191)`  | `rgb(248, 113, 113)` |
| `:active column-rule-color` (follows `color`)         | `rgb(45, 212, 191)`  | `rgb(248, 113, 113)` |
| `:active row-rule-color` (follows `color`)            | `rgb(45, 212, 191)`  | `rgb(248, 113, 113)` |
| `:active text-decoration-color` (follows `color`)     | `rgb(45, 212, 191)`  | `rgb(248, 113, 113)` |
| `:active text-emphasis-color` (follows `color`)       | `rgb(45, 212, 191)`  | `rgb(248, 113, 113)` |
| `:active -webkit-text-fill-color` (follows `color`)   | `rgb(45, 212, 191)`  | `rgb(248, 113, 113)` |
| `:active -webkit-text-stroke-color` (follows `color`) | `rgb(45, 212, 191)`  | `rgb(248, 113, 113)` |

</details>

### Save button

The Save button changes padding from `14px 28px` to `18px 32px` and background from teal to red. It is now 8px taller and 8px wider.

<img src="readme/live-report/crops/demo-button-900-4-1-where.png" width="320" alt="Where on demo-button @ 900: Save button highlighted"><br><sub>Where: Save button on demo-button @ 900</sub>

| Before                                                                                                           | After                                                                                                          |
| ---------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| <img src="readme/live-report/crops/demo-button-900-4-before.png" width="340" alt="Before: the save button"> | <img src="readme/live-report/crops/demo-button-900-4-after.png" width="340" alt="After: the save button"> |

<details>
<summary>Show the CSS</summary>

| Property                | Before              | After              |
| ----------------------- | ------------------- | ------------------ |
| `padding` (8 longhands) | `14px 28px`         | `18px 32px`        |
| `background-color`      | `rgb(20, 184, 166)` | `rgb(220, 38, 38)` |

</details>

- [ ] **Approve all changes**

---

_Tick **Approve all changes** to turn the **StyleProof** check green — write access required, and not the pull request author. One tick signs it off. A new push that changes styles or surfaces re-opens it._
