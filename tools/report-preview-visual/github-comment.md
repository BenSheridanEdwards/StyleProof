## 🗺️ StyleProof report

> [!NOTE]
> **Design preview, not shipped.** Built from real fixture captures. It does not certify these changes.

**3 changes to review** on `index` at 1280px wide: 9 elements, 4 changed CSS rules.

### Card titles

The titles on all 3 product cards (Lamp, Chair, Rug) change from dark indigo to dark red.

<img src="shots/overview/card-titles.png" width="320" alt="Where on the page: 3 titles highlighted"><br><sub>Where: 3 titles on the page</sub>

| Before | After |
| --- | --- |
| <img src="shots/clean/main-rest-crop-12-151-424x179.png" width="340" alt="Before: the first card title"> | <img src="shots/clean/s1-colour-rest-crop-12-151-424x179.png" width="340" alt="After: the first card title"> |

<details>
<summary>Show the CSS</summary>

`h2.card-title` · 3 elements · changed rule `.card-title` in `/styles.css`

| Property | Before | After |
| --- | --- | --- |
| `color` | `#1e3c78` | `#961e3c` |
| `border-color` (8 longhands) | `#1e3c78` | `#961e3c` |
| `caret-color` (follows `color`) | `#1e3c78` | `#961e3c` |
| `column-rule-color` (follows `color`) | `#1e3c78` | `#961e3c` |
| `outline-color` (follows `color`) | `#1e3c78` | `#961e3c` |
| `row-rule-color` (follows `color`) | `#1e3c78` | `#961e3c` |
| `text-decoration-color` (follows `color`) | `#1e3c78` | `#961e3c` |
| `text-emphasis-color` (follows `color`) | `#1e3c78` | `#961e3c` |
| `-webkit-text-fill-color` (follows `color`) | `#1e3c78` | `#961e3c` |
| `-webkit-text-stroke-color` (follows `color`) | `#1e3c78` | `#961e3c` |

</details>

### Product cards

All 3 product cards get more space inside, so their content moves in from the edge and each card grows 16px taller.

<img src="shots/overview/product-cards.png" width="320" alt="Where on the page: 3 cards highlighted"><br><sub>Where: 3 cards on the page</sub>

| Before | After |
| --- | --- |
| <img src="shots/clean/main-rest-crop-12-151-424x179.png" width="340" alt="Before: the first product card"> | <img src="shots/clean/s2-spacing-rest-crop-12-151-424x179.png" width="340" alt="After: the first product card"> |

<details>
<summary>Show the CSS</summary>

`article.card` · 3 elements · changed rule `.card` in `/styles.css`

| Property | Before | After |
| --- | --- | --- |
| `padding` (8 longhands) | `16px` | `24px` |

</details>

### Add to basket buttons

On all 3 cards, hovering turns the button red instead of blue and the keyboard focus ring turns green instead of amber. The resting button is unchanged.

<img src="shots/overview/add-to-basket-buttons.png" width="320" alt="Where on the page: 3 buttons highlighted"><br><sub>Where: 3 buttons on the page</sub>

**While hovered**

| Before | After |
| --- | --- |
| <img src="shots/clean/main-hover-crop-12-151-424x179.png" width="340" alt="Before: the first Add to basket button while hovered"> | <img src="shots/clean/s3-hover-focus-hover-crop-12-151-424x179.png" width="340" alt="After: the first Add to basket button while hovered"> |

**While focused**

| Before | After |
| --- | --- |
| <img src="shots/clean/main-focus-crop-12-151-424x179.png" width="340" alt="Before: the first Add to basket button while focused"> | <img src="shots/clean/s3-hover-focus-focus-crop-12-151-424x179.png" width="340" alt="After: the first Add to basket button while focused"> |

<details>
<summary>Show the CSS</summary>

`button.btn` · 3 elements · changed rules `.btn:focus-visible`, `.btn:hover` in `/styles.css`

| Property | Before | After |
| --- | --- | --- |
| `:hover background-color` | `#1e46aa` | `#c82828` |
| `:focus outline-color` | `#faa000` | `#00a050` |

</details>

---

[**Open the full visual report →**](index.html)

_Certify mode: the report shows changed or new surfaces, so the certify gate fails this job. Review them; to accept, rebuild the map with `styleproof-map` and rerun the report._
