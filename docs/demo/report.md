## 🗺️ StyleProof report

**4 changes to review** on `home` and `pricing` at 900px wide: 3 elements.

⚠ StyleProof could not confirm that the before and after captures show the app in the same state (same data and fixtures). A change in this report could come from different content, not from this pull request, so check each one is intended. To remove this warning, declare `productState` in the capture spec on both sides.


🆕 **1 new surface** with no baseline to compare: `pricing @ 900`. Review it before it becomes part of the baseline.

🧱 **2 visible elements were added or removed** — they need review.

- The duplicate control was added on `duplicate-insertion` at 900px wide.
- The scope switch was added on `sibling-insertion` at 900px wide.

📝 _3 content/structure change(s) below._

## One-sided pages, states, or surfaces — review first

### `pricing@900` · new surface <!-- styleproof-new -->

_pricing @ 900_

![new surface — after](crops/pricing-900-1-new.png)

<sub>after · pricing @ 900</sub>

## Changes

### Caret
<!-- styleproof-section %7B%22v%22%3A1%2C%22id%22%3A%22caret%22%2C%22paths%22%3A%5B%22body%20%3E%20header%3Anth%2Dchild(1)%20%3E%20span%3Anth%2Dchild(1)%22%5D%2C%22more%22%3A0%2C%22pairs%22%3A%5B%7B%22state%22%3A%22rest%22%2C%22before%22%3A%22crops%2Fhome%2D900%2D2%2Dbefore.png%22%2C%22after%22%3A%22crops%2Fhome%2D900%2D2%2Dafter.png%22%2C%22width%22%3A320%2C%22height%22%3A180%2C%22what%22%3A%22the%20caret%22%7D%5D%2C%22where%22%3A%5B%7B%22image%22%3A%22crops%2Fhome%2D900%2D2%2D1%2Dwhere.png%22%2C%22side%22%3A%22after%22%2C%22page%22%3A%5B900%2C600%5D%2C%22view%22%3A%5B0%2C0%2C900%2C200%5D%2C%22boxes%22%3A%5B%5B150%2C40%2C12%2C16%5D%5D%7D%5D%2C%22pages%22%3A%5B%7B%22state%22%3A%22rest%22%2C%22before%22%3A%22crops%2Fhome%2D900%2Dpage%2Dbase.png%22%2C%22after%22%3A%22crops%2Fhome%2D900%2Dpage%2Dhead.png%22%2C%22width%22%3A900%2C%22height%22%3A600%7D%5D%7D -->

The caret changes text colour from gray to blue.

<img src="crops/home-900-2-1-where.png" width="320" alt="Where on home @ 900: Caret highlighted"><br><sub>Where: Caret on home @ 900</sub>

| Before | After |
| --- | --- |
| <img src="crops/home-900-2-before.png" width="320" alt="Before: the caret"> | <img src="crops/home-900-2-after.png" width="320" alt="After: the caret"> |

Also in view: `button.cta` (Cta)

<details>
<summary>Show the CSS</summary>

| Property | Before | After |
| --- | --- | --- |
| `color` | `rgb(156, 163, 175)` | `rgb(37, 99, 235)` |

</details>
<!-- styleproof-section-end -->

### Cta
<!-- styleproof-section %7B%22v%22%3A1%2C%22id%22%3A%22cta%22%2C%22paths%22%3A%5B%22body%20%3E%20main%3Anth%2Dchild(2)%20%3E%20button%3Anth%2Dchild(1)%22%5D%2C%22more%22%3A0%2C%22pairs%22%3A%5B%7B%22state%22%3A%22rest%22%2C%22before%22%3A%22crops%2Fhome%2D900%2D3%2Dbefore.png%22%2C%22after%22%3A%22crops%2Fhome%2D900%2D3%2Dafter.png%22%2C%22width%22%3A320%2C%22height%22%3A182%2C%22what%22%3A%22the%20cta%22%7D%5D%2C%22where%22%3A%5B%7B%22image%22%3A%22crops%2Fhome%2D900%2D3%2D1%2Dwhere.png%22%2C%22side%22%3A%22after%22%2C%22page%22%3A%5B900%2C600%5D%2C%22view%22%3A%5B0%2C17%2C900%2C183%5D%2C%22boxes%22%3A%5B%5B40%2C110%2C180%2C52%5D%5D%7D%5D%2C%22pages%22%3A%5B%7B%22state%22%3A%22rest%22%2C%22before%22%3A%22crops%2Fhome%2D900%2Dpage%2Dbase.png%22%2C%22after%22%3A%22crops%2Fhome%2D900%2Dpage%2Dhead.png%22%2C%22width%22%3A900%2C%22height%22%3A600%7D%5D%7D -->

The cta changes background from blue to red.

<img src="crops/home-900-3-1-where.png" width="320" alt="Where on home @ 900: Cta highlighted"><br><sub>Where: Cta on home @ 900</sub>

| Before | After |
| --- | --- |
| <img src="crops/home-900-3-before.png" width="320" alt="Before: the cta"> | <img src="crops/home-900-3-after.png" width="320" alt="After: the cta"> |

Also in view: `span.caret` (Caret)

<details>
<summary>Show the CSS</summary>

| Property | Before | After |
| --- | --- | --- |
| `background-color` | `rgb(37, 99, 235)` | `rgb(220, 38, 38)` |

</details>
<!-- styleproof-section-end -->

### Off canvas status
<!-- styleproof-section %7B%22v%22%3A1%2C%22id%22%3A%22off%2Dcanvas%2Dstatus%22%2C%22paths%22%3A%5B%22body%20%3E%20aside%3Anth%2Dchild(3)%22%5D%2C%22more%22%3A0%2C%22pairs%22%3A%5B%5D%2C%22where%22%3A%5B%5D%2C%22pages%22%3A%5B%7B%22state%22%3A%22rest%22%2C%22before%22%3A%22crops%2Fhome%2D900%2Dpage%2Dbase.png%22%2C%22after%22%3A%22crops%2Fhome%2D900%2Dpage%2Dhead.png%22%2C%22width%22%3A900%2C%22height%22%3A600%7D%5D%7D -->

The off canvas status changes opacity from `0.85` to `1`.

_On home @ 900_

_The changed element is not visible in the captured page (it is outside the screenshot canvas, hidden at this breakpoint, or background content behind an active modal), so a before/after crop would be misleading._

<details>
<summary>Show the CSS</summary>

| Property | Before | After |
| --- | --- | --- |
| `opacity` | `0.85` | `1` |

</details>
<!-- styleproof-section-end -->

---

## 📝 Content and structure changes

<!-- styleproof-section text -->
### `duplicate-insertion@900` · 1 content/structure change(s)

_3 content/structure change(s). Pure text, invisible/zero-size DOM churn, retags, and live/age/clock text stay advisory and do not alone change the verdict; the visible additions/removals are named at the top._

**`button.duplicate-control`**

- element added

<img src="crops/duplicate-insertion-900-content-1-where.png" width="320" alt="Where on the page: 1 changed element highlighted"><br><sub>Where: 1 changed element on the page</sub>

| Before | After |
| --- | --- |
| <img src="crops/duplicate-insertion-900-content-1-before.png" width="320" alt="Before: the changed content"> | <img src="crops/duplicate-insertion-900-content-1-after.png" width="320" alt="After: the changed content"> |

<!-- styleproof-section-end -->

<!-- styleproof-section text -->
### `home@900` · 1 content/structure change(s)

**`span.content-label`**

- before: `Old`
- after: `New`

<img src="crops/home-900-content-2-where.png" width="320" alt="Where on the page: 1 changed element highlighted"><br><sub>Where: 1 changed element on the page</sub>

| Before | After |
| --- | --- |
| <img src="crops/home-900-content-2-before.png" width="340" alt="Before: the changed content"> | <img src="crops/home-900-content-2-after.png" width="340" alt="After: the changed content"> |

<!-- styleproof-section-end -->

<!-- styleproof-section text -->
### `sibling-insertion@900` · 1 content/structure change(s)

**`div.scope-switch`**

- element added

<img src="crops/sibling-insertion-900-content-3-where.png" width="320" alt="Where on the page: 1 changed element highlighted"><br><sub>Where: 1 changed element on the page</sub>

| Before | After |
| --- | --- |
| <img src="crops/sibling-insertion-900-content-3-before.png" width="320" alt="Before: the changed content"> | <img src="crops/sibling-insertion-900-content-3-after.png" width="320" alt="After: the changed content"> |

<!-- styleproof-section-end -->
<!-- styleproof-captured %7B%22v%22%3A1%2C%22pages%22%3A%5B%7B%22base%22%3A%22duplicate%2Dinsertion%22%2C%22widths%22%3A%5B900%5D%2C%22states%22%3A%5B%5D%7D%2C%7B%22base%22%3A%22home%22%2C%22widths%22%3A%5B900%5D%2C%22states%22%3A%5B%5D%7D%2C%7B%22base%22%3A%22pricing%22%2C%22widths%22%3A%5B900%5D%2C%22states%22%3A%5B%5D%7D%2C%7B%22base%22%3A%22sibling%2Dinsertion%22%2C%22widths%22%3A%5B900%5D%2C%22states%22%3A%5B%5D%7D%5D%2C%22recipes%22%3A%5B%5D%2C%22rules%22%3A%5B%5D%7D -->
