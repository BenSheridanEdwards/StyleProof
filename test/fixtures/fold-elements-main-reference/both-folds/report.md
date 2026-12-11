## 🗺️ StyleProof report

**3 changes to review** on `home` and `pricing` at 1280px wide: 4 elements.

⚠ StyleProof could not confirm that the before and after captures show the app in the same state (same data and fixtures). A change in this report could come from different content, not from this pull request, so check each one is intended. To remove this warning, declare `productState` in the capture spec on both sides.



## Changes

### Get started button
<!-- styleproof-section %7B%22v%22%3A1%2C%22id%22%3A%22get%2Dstarted%2Dbutton%22%2C%22paths%22%3A%5B%22body%20%3E%20main%20%3E%20button%3Anth%2Dchild(1)%22%5D%2C%22more%22%3A0%2C%22pairs%22%3A%5B%7B%22state%22%3A%22rest%22%2C%22before%22%3A%22crops%2Fhome%2D1280%2D1%2Dbefore.png%22%2C%22after%22%3A%22crops%2Fhome%2D1280%2D1%2Dafter.png%22%2C%22width%22%3A320%2C%22height%22%3A180%2C%22what%22%3A%22the%20get%20started%20button%22%7D%5D%2C%22where%22%3A%5B%7B%22image%22%3A%22crops%2Fhome%2D1280%2D1%2D1%2Dwhere.png%22%2C%22side%22%3A%22after%22%2C%22page%22%3A%5B1000%2C600%5D%2C%22view%22%3A%5B0%2C0%2C1000%2C266%5D%2C%22boxes%22%3A%5B%5B20%2C100%2C108%2C44%5D%5D%7D%5D%2C%22pages%22%3A%5B%7B%22state%22%3A%22rest%22%2C%22before%22%3A%22crops%2Fhome%2D1280%2Dpage%2Dbase.png%22%2C%22after%22%3A%22crops%2Fhome%2D1280%2Dpage%2Dhead.png%22%2C%22width%22%3A1000%2C%22height%22%3A600%7D%5D%7D -->

The Get started button changes padding from `12px 20px` to `14px 24px` and background from blue to purple. It is now 4px taller and 8px wider.

<img src="crops/home-1280-1-1-where.png" width="320" alt="Where on home @ 1280: Get started button highlighted"><br><sub>Where: Get started button on home @ 1280</sub>

| Before | After |
| --- | --- |
| <img src="crops/home-1280-1-before.png" width="320" alt="Before: the get started button"> | <img src="crops/home-1280-1-after.png" width="320" alt="After: the get started button"> |

<details>
<summary>Show the CSS</summary>

| Property | Before | After |
| --- | --- | --- |
| `padding` (4 longhands) | `12px 20px` | `14px 24px` |
| `background-color` | `#2563eb` | `#7c3aed` |

</details>
<!-- styleproof-section-end -->

### Save button
<!-- styleproof-section %7B%22v%22%3A1%2C%22id%22%3A%22save%2Dbutton%22%2C%22paths%22%3A%5B%22body%20%3E%20button.save%22%5D%2C%22more%22%3A0%2C%22pairs%22%3A%5B%7B%22state%22%3A%22rest%22%2C%22before%22%3A%22crops%2Fhome%2D1280%2D2%2Dbefore.png%22%2C%22after%22%3A%22crops%2Fhome%2D1280%2D2%2Dafter.png%22%2C%22width%22%3A320%2C%22height%22%3A180%2C%22what%22%3A%22the%20save%20button%22%7D%5D%2C%22where%22%3A%5B%7B%22image%22%3A%22crops%2Fhome%2D1280%2D2%2D1%2Dwhere.png%22%2C%22side%22%3A%22after%22%2C%22page%22%3A%5B1000%2C600%5D%2C%22view%22%3A%5B0%2C334%2C1000%2C266%5D%2C%22boxes%22%3A%5B%5B800%2C500%2C60%2C30%5D%5D%7D%5D%2C%22pages%22%3A%5B%7B%22state%22%3A%22rest%22%2C%22before%22%3A%22crops%2Fhome%2D1280%2Dpage%2Dbase.png%22%2C%22after%22%3A%22crops%2Fhome%2D1280%2Dpage%2Dhead.png%22%2C%22width%22%3A1000%2C%22height%22%3A600%7D%5D%7D -->

The Save button changes text colour from black to red.

<img src="crops/home-1280-2-1-where.png" width="320" alt="Where on home @ 1280: Save button highlighted"><br><sub>Where: Save button on home @ 1280</sub>

_On home @ 1280 and pricing @ 1280_

| Before | After |
| --- | --- |
| <img src="crops/home-1280-2-before.png" width="320" alt="Before: the save button"> | <img src="crops/home-1280-2-after.png" width="320" alt="After: the save button"> |

<details>
<summary>Show the CSS</summary>

| Property | Before | After |
| --- | --- | --- |
| `color` | `#000000` | `#ff0000` |

</details>
<!-- styleproof-section-end -->

### Choose buttons
<!-- styleproof-section %7B%22v%22%3A1%2C%22id%22%3A%22choose%2Dbuttons%22%2C%22paths%22%3A%5B%22body%20%3E%20div%3Anth%2Dchild(1)%20%3E%20button%3Anth%2Dchild(3)%22%2C%22body%20%3E%20div%3Anth%2Dchild(2)%20%3E%20button%3Anth%2Dchild(3)%22%5D%2C%22more%22%3A0%2C%22pairs%22%3A%5B%7B%22state%22%3A%22rest%22%2C%22before%22%3A%22crops%2Fpricing%2D1280%2D3%2Dbefore.png%22%2C%22after%22%3A%22crops%2Fpricing%2D1280%2D3%2Dafter.png%22%2C%22width%22%3A332%2C%22height%22%3A180%2C%22what%22%3A%22the%20first%20choose%20button%22%7D%5D%2C%22where%22%3A%5B%7B%22image%22%3A%22crops%2Fpricing%2D1280%2D3%2D1%2Dwhere.png%22%2C%22side%22%3A%22after%22%2C%22page%22%3A%5B1000%2C600%5D%2C%22view%22%3A%5B0%2C69%2C1000%2C266%5D%2C%22boxes%22%3A%5B%5B20%2C180%2C108%2C44%5D%2C%5B220%2C180%2C108%2C44%5D%5D%7D%5D%2C%22pages%22%3A%5B%7B%22state%22%3A%22rest%22%2C%22before%22%3A%22crops%2Fpricing%2D1280%2Dpage%2Dbase.png%22%2C%22after%22%3A%22crops%2Fpricing%2D1280%2Dpage%2Dhead.png%22%2C%22width%22%3A1000%2C%22height%22%3A600%7D%5D%7D -->

Both Choose buttons change padding from `12px 20px` to `14px 24px` and background from blue to purple. Each is now 4px taller and 8px wider.

<img src="crops/pricing-1280-3-1-where.png" width="320" alt="Where on pricing @ 1280: Choose buttons highlighted"><br><sub>Where: Choose buttons on pricing @ 1280</sub>

| Before | After |
| --- | --- |
| <img src="crops/pricing-1280-3-before.png" width="332" alt="Before: the first choose button"> | <img src="crops/pricing-1280-3-after.png" width="332" alt="After: the first choose button"> |

<details>
<summary>Show the CSS</summary>

| Property | Before | After |
| --- | --- | --- |
| `padding` (4 longhands) | `12px 20px` | `14px 24px` |
| `background-color` | `#2563eb` | `#7c3aed` |

</details>
<!-- styleproof-section-end -->

_Nothing else — no other element or inventory changes in this compare._
<!-- styleproof-captured %7B%22v%22%3A1%2C%22pages%22%3A%5B%7B%22base%22%3A%22home%22%2C%22widths%22%3A%5B1280%5D%2C%22states%22%3A%5B%5D%7D%2C%7B%22base%22%3A%22pricing%22%2C%22widths%22%3A%5B1280%5D%2C%22states%22%3A%5B%5D%7D%5D%2C%22recipes%22%3A%5B%5D%2C%22rules%22%3A%5B%5D%7D -->
