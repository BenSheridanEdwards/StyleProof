## 🗺️ StyleProof report

**3 changes to review** on `index` and `legacy` at 768px wide: 3 elements.

⚠ StyleProof could not confirm that the before and after captures show the app in the same state (same data and fixtures). A change in this report could come from different content, not from this pull request, so check each one is intended. To remove this warning, declare `productState` in the capture spec on both sides.



## Changes

### Copy
<!-- styleproof-section %7B%22v%22%3A1%2C%22id%22%3A%22copy%22%2C%22paths%22%3A%5B%22body%20%3E%20main%20%3E%20p%3Anth%2Dchild(2)%22%5D%2C%22more%22%3A0%2C%22pairs%22%3A%5B%7B%22state%22%3A%22rest%22%2C%22before%22%3A%22crops%2Findex%2D768%2D1%2Dbefore.png%22%2C%22after%22%3A%22crops%2Findex%2D768%2D1%2Dafter.png%22%2C%22width%22%3A752%2C%22height%22%3A180%2C%22what%22%3A%22the%20copy%22%7D%5D%2C%22where%22%3A%5B%7B%22image%22%3A%22crops%2Findex%2D768%2D1%2D1%2Dwhere.png%22%2C%22side%22%3A%22after%22%2C%22page%22%3A%5B768%2C600%5D%2C%22view%22%3A%5B0%2C4%2C768%2C204%5D%2C%22boxes%22%3A%5B%5B20%2C88%2C728%2C36%5D%5D%7D%5D%2C%22pages%22%3A%5B%7B%22state%22%3A%22rest%22%2C%22before%22%3A%22crops%2Findex%2D768%2Dpage%2Dbase.png%22%2C%22after%22%3A%22crops%2Findex%2D768%2Dpage%2Dhead.png%22%2C%22width%22%3A768%2C%22height%22%3A600%7D%5D%7D -->

The copy (HelloHello) changes text colour from `#111827` to `#dc2626`. It is now 18px taller.

<img src="crops/index-768-1-1-where.png" width="320" alt="Where on index @ 768: Copy highlighted"><br><sub>Where: Copy on index @ 768</sub>

| Before | After |
| --- | --- |
| <img src="crops/index-768-1-before.png" width="340" alt="Before: the copy"> | <img src="crops/index-768-1-after.png" width="340" alt="After: the copy"> |

Also in view: `button.btn` (Go button)

<details>
<summary>Show the CSS</summary>

| Property | Before | After |
| --- | --- | --- |
| `color` | `rgb(17, 24, 39)` | `rgb(220, 38, 38)` |

</details>
<!-- styleproof-section-end -->

### Go button
<!-- styleproof-section %7B%22v%22%3A1%2C%22id%22%3A%22go%2Dbutton%22%2C%22paths%22%3A%5B%22body%20%3E%20button%3Anth%2Dchild(2)%22%5D%2C%22more%22%3A0%2C%22pairs%22%3A%5B%7B%22state%22%3A%22rest%22%2C%22before%22%3A%22crops%2Findex%2D768%2D2%2Dbefore.png%22%2C%22after%22%3A%22crops%2Findex%2D768%2D2%2Dafter.png%22%2C%22width%22%3A320%2C%22height%22%3A180%2C%22what%22%3A%22the%20go%20button%22%7D%5D%2C%22where%22%3A%5B%7B%22image%22%3A%22crops%2Findex%2D768%2D2%2D1%2Dwhere.png%22%2C%22side%22%3A%22after%22%2C%22page%22%3A%5B768%2C600%5D%2C%22view%22%3A%5B0%2C82%2C768%2C204%5D%2C%22boxes%22%3A%5B%5B20%2C164%2C80%2C40%5D%5D%7D%5D%2C%22pages%22%3A%5B%7B%22state%22%3A%22rest%22%2C%22before%22%3A%22crops%2Findex%2D768%2Dpage%2Dbase.png%22%2C%22after%22%3A%22crops%2Findex%2D768%2Dpage%2Dhead.png%22%2C%22width%22%3A768%2C%22height%22%3A600%7D%5D%7D -->

The Go button changes background from blue to purple, `padding-left` from `16px` to `20px` and `padding-right` from `16px` to `20px`. It is now 8px wider.

<img src="crops/index-768-2-1-where.png" width="320" alt="Where on index @ 768: Go button highlighted"><br><sub>Where: Go button on index @ 768</sub>

| Before | After |
| --- | --- |
| <img src="crops/index-768-2-before.png" width="320" alt="Before: the go button"> | <img src="crops/index-768-2-after.png" width="320" alt="After: the go button"> |

Also in view: `p.copy` (Copy)

<details>
<summary>Show the CSS</summary>

| Property | Before | After |
| --- | --- | --- |
| `background-color` | `rgb(37, 99, 235)` | `rgb(124, 58, 237)` |
| `padding-left` | `16px` | `20px` |
| `padding-right` | `16px` | `20px` |

</details>
<!-- styleproof-section-end -->

### Go button
<!-- styleproof-section %7B%22v%22%3A1%2C%22id%22%3A%22go%2Dbutton%2D2%22%2C%22paths%22%3A%5B%22body%20%3E%20button%3Anth%2Dchild(2)%22%5D%2C%22more%22%3A0%2C%22pairs%22%3A%5B%7B%22state%22%3A%22rest%22%2C%22before%22%3A%22crops%2Flegacy%2D768%2D3%2Dbefore.png%22%2C%22after%22%3A%22crops%2Flegacy%2D768%2D3%2Dafter.png%22%2C%22width%22%3A320%2C%22height%22%3A180%2C%22what%22%3A%22the%20go%20button%22%7D%5D%2C%22where%22%3A%5B%7B%22image%22%3A%22crops%2Flegacy%2D768%2D3%2D1%2Dwhere.png%22%2C%22side%22%3A%22after%22%2C%22page%22%3A%5B768%2C600%5D%2C%22view%22%3A%5B0%2C64%2C768%2C204%5D%2C%22boxes%22%3A%5B%5B20%2C146%2C72%2C40%5D%5D%7D%5D%2C%22pages%22%3A%5B%7B%22state%22%3A%22rest%22%2C%22before%22%3A%22crops%2Flegacy%2D768%2Dpage%2Dbase.png%22%2C%22after%22%3A%22crops%2Flegacy%2D768%2Dpage%2Dhead.png%22%2C%22width%22%3A768%2C%22height%22%3A600%7D%5D%7D -->

The Go button changes background from blue to purple.

<img src="crops/legacy-768-3-1-where.png" width="320" alt="Where on legacy @ 768: Go button highlighted"><br><sub>Where: Go button on legacy @ 768</sub>

| Before | After |
| --- | --- |
| <img src="crops/legacy-768-3-before.png" width="320" alt="Before: the go button"> | <img src="crops/legacy-768-3-after.png" width="320" alt="After: the go button"> |

<details>
<summary>Show the CSS</summary>

| Property | Before | After |
| --- | --- | --- |
| `background-color` | `rgb(37, 99, 235)` | `rgb(124, 58, 237)` |

</details>
<!-- styleproof-section-end -->

<!-- styleproof-section text -->
### Folded size/position rows outside the crops

_legacy @ 768_

_see changes_ (+4 size/position rows folded)

<details>
<summary>Show details</summary>

Folded size/position rows:

**Card** `div.card`

Style:

| Property | Before | After |
| --- | --- | --- |
| `inline-size` | `240px` | `280px` |
| `perspective-origin` | `120px 20px` | `140px 20px` |
| `transform-origin` | `120px 20px` | `140px 20px` |
| `width` | `240px` | `280px` |

</details>
<!-- styleproof-section-end -->

_Nothing else — no other element or inventory changes in this compare._
<!-- styleproof-captured %7B%22v%22%3A1%2C%22pages%22%3A%5B%7B%22base%22%3A%22index%22%2C%22widths%22%3A%5B768%5D%2C%22states%22%3A%5B%5D%7D%2C%7B%22base%22%3A%22legacy%22%2C%22widths%22%3A%5B768%5D%2C%22states%22%3A%5B%5D%7D%5D%2C%22recipes%22%3A%5B%5D%2C%22rules%22%3A%5B%5D%7D -->
