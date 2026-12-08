## 🗺️ StyleProof report

**2 changes to review** on `demo-button` at 900px wide: 2 elements.


## Changes

### Docs link
<!-- styleproof-section %7B%22v%22%3A1%2C%22id%22%3A%22docs%2Dlink%22%2C%22paths%22%3A%5B%22body%20%3E%20header%3Anth%2Dchild(1)%20%3E%20div%3Anth%2Dchild(2)%20%3E%20a%3Asp%2Dkey(1ipc5ag)%22%5D%2C%22more%22%3A0%2C%22pairs%22%3A%5B%7B%22state%22%3A%22hover%22%2C%22before%22%3A%22crops%2Fdemo%2Dbutton%2D900%2D1%2Dbefore.png%22%2C%22after%22%3A%22crops%2Fdemo%2Dbutton%2D900%2D1%2Dafter.png%22%2C%22width%22%3A320%2C%22height%22%3A180%2C%22what%22%3A%22the%20docs%20link%22%7D%2C%7B%22state%22%3A%22focus%22%2C%22before%22%3A%22crops%2Fdemo%2Dbutton%2D900%2D2%2Dbefore.png%22%2C%22after%22%3A%22crops%2Fdemo%2Dbutton%2D900%2D2%2Dafter.png%22%2C%22width%22%3A320%2C%22height%22%3A180%2C%22what%22%3A%22the%20docs%20link%22%7D%2C%7B%22state%22%3A%22active%22%2C%22before%22%3A%22crops%2Fdemo%2Dbutton%2D900%2D3%2Dbefore.png%22%2C%22after%22%3A%22crops%2Fdemo%2Dbutton%2D900%2D3%2Dafter.png%22%2C%22width%22%3A320%2C%22height%22%3A180%2C%22what%22%3A%22the%20docs%20link%22%7D%5D%2C%22where%22%3A%5B%7B%22image%22%3A%22crops%2Fdemo%2Dbutton%2D900%2D3%2D1%2Dwhere.png%22%2C%22side%22%3A%22after%22%2C%22page%22%3A%5B900%2C640%5D%2C%22view%22%3A%5B0%2C0%2C900%2C239%5D%2C%22boxes%22%3A%5B%5B757%2C16%2C51%2C33%5D%5D%7D%5D%2C%22pages%22%3A%5B%7B%22state%22%3A%22rest%22%2C%22before%22%3A%22crops%2Fdemo%2Dbutton%2D900%2Dpage%2Dbase.png%22%2C%22after%22%3A%22crops%2Fdemo%2Dbutton%2D900%2Dpage%2Dhead.png%22%2C%22width%22%3A900%2C%22height%22%3A640%7D%2C%7B%22state%22%3A%22hover%22%2C%22before%22%3A%22crops%2Fdemo%2Dbutton%2D900%2Dpage%2Dhover%2Dbase.png%22%2C%22after%22%3A%22crops%2Fdemo%2Dbutton%2D900%2Dpage%2Dhover%2Dhead.png%22%2C%22width%22%3A900%2C%22height%22%3A640%7D%2C%7B%22state%22%3A%22focus%22%2C%22before%22%3A%22crops%2Fdemo%2Dbutton%2D900%2Dpage%2Dfocus%2Dbase.png%22%2C%22after%22%3A%22crops%2Fdemo%2Dbutton%2D900%2Dpage%2Dfocus%2Dhead.png%22%2C%22width%22%3A900%2C%22height%22%3A640%7D%2C%7B%22state%22%3A%22active%22%2C%22before%22%3A%22crops%2Fdemo%2Dbutton%2D900%2Dpage%2Dactive%2Dbase.png%22%2C%22after%22%3A%22crops%2Fdemo%2Dbutton%2D900%2Dpage%2Dactive%2Dhead.png%22%2C%22width%22%3A900%2C%22height%22%3A640%7D%5D%7D -->

On the Docs link, the text colour changes from `#a5f3fc` to `#fca5a5` when hovered, the outline colour changes from `#5eead4` to `#fca5a5` when focused, and the text colour changes from `#2dd4bf` to `#f87171` when pressed. At rest it looks the same.

<img src="crops/demo-button-900-3-1-where.png" width="320" alt="Where on demo-button @ 900: Docs link highlighted"><br><sub>Where: Docs link on demo-button @ 900</sub>

**While hovered**

| Before | After |
| --- | --- |
| <img src="crops/demo-button-900-1-before.png" width="340" alt="Before: the docs link in :hover"> | <img src="crops/demo-button-900-1-after.png" width="340" alt="After: the docs link in :hover"> |

**While focused**

| Before | After |
| --- | --- |
| <img src="crops/demo-button-900-2-before.png" width="340" alt="Before: the docs link in :focus"> | <img src="crops/demo-button-900-2-after.png" width="340" alt="After: the docs link in :focus"> |

**While pressed**

| Before | After |
| --- | --- |
| <img src="crops/demo-button-900-3-before.png" width="340" alt="Before: the docs link in :active"> | <img src="crops/demo-button-900-3-after.png" width="340" alt="After: the docs link in :active"> |

<details>
<summary>Show the CSS</summary>

**`a.link`**

| Property | Before | After |
| --- | --- | --- |
| `:hover color` | `rgb(165, 243, 252)` | `rgb(252, 165, 165)` |
| `:focus outline-color` | `rgb(94, 234, 212)` | `rgb(252, 165, 165)` |
| `:active color` | `rgb(45, 212, 191)` | `rgb(248, 113, 113)` |
| `:hover caret-color` (follows `color`) | `rgb(165, 243, 252)` | `rgb(252, 165, 165)` |
| `:hover outline-color` (follows `color`) | `rgb(165, 243, 252)` | `rgb(252, 165, 165)` |
| `:hover column-rule-color` (follows `color`) | `rgb(165, 243, 252)` | `rgb(252, 165, 165)` |
| `:hover row-rule-color` (follows `color`) | `rgb(165, 243, 252)` | `rgb(252, 165, 165)` |
| `:hover text-decoration-color` (follows `color`) | `rgb(165, 243, 252)` | `rgb(252, 165, 165)` |
| `:hover text-emphasis-color` (follows `color`) | `rgb(165, 243, 252)` | `rgb(252, 165, 165)` |
| `:hover -webkit-text-fill-color` (follows `color`) | `rgb(165, 243, 252)` | `rgb(252, 165, 165)` |
| `:hover -webkit-text-stroke-color` (follows `color`) | `rgb(165, 243, 252)` | `rgb(252, 165, 165)` |
| `:active caret-color` (follows `color`) | `rgb(45, 212, 191)` | `rgb(248, 113, 113)` |
| `:active outline-color` (follows `color`) | `rgb(45, 212, 191)` | `rgb(248, 113, 113)` |
| `:active column-rule-color` (follows `color`) | `rgb(45, 212, 191)` | `rgb(248, 113, 113)` |
| `:active row-rule-color` (follows `color`) | `rgb(45, 212, 191)` | `rgb(248, 113, 113)` |
| `:active text-decoration-color` (follows `color`) | `rgb(45, 212, 191)` | `rgb(248, 113, 113)` |
| `:active text-emphasis-color` (follows `color`) | `rgb(45, 212, 191)` | `rgb(248, 113, 113)` |
| `:active -webkit-text-fill-color` (follows `color`) | `rgb(45, 212, 191)` | `rgb(248, 113, 113)` |
| `:active -webkit-text-stroke-color` (follows `color`) | `rgb(45, 212, 191)` | `rgb(248, 113, 113)` |

</details>
<!-- styleproof-section-end -->

### Save button
<!-- styleproof-section %7B%22v%22%3A1%2C%22id%22%3A%22save%2Dbutton%22%2C%22paths%22%3A%5B%22body%20%3E%20main%3Anth%2Dchild(2)%20%3E%20section%3Anth%2Dchild(2)%20%3E%20button%3Anth%2Dchild(2)%22%5D%2C%22more%22%3A0%2C%22pairs%22%3A%5B%7B%22state%22%3A%22rest%22%2C%22before%22%3A%22crops%2Fdemo%2Dbutton%2D900%2D4%2Dbefore.png%22%2C%22after%22%3A%22crops%2Fdemo%2Dbutton%2D900%2D4%2Dafter.png%22%2C%22width%22%3A320%2C%22height%22%3A180%2C%22what%22%3A%22the%20save%20button%22%7D%5D%2C%22where%22%3A%5B%7B%22image%22%3A%22crops%2Fdemo%2Dbutton%2D900%2D4%2D1%2Dwhere.png%22%2C%22side%22%3A%22after%22%2C%22page%22%3A%5B900%2C640%5D%2C%22view%22%3A%5B0%2C120%2C900%2C239%5D%2C%22boxes%22%3A%5B%5B42%2C213%2C107%2C53%5D%5D%7D%5D%2C%22pages%22%3A%5B%7B%22state%22%3A%22rest%22%2C%22before%22%3A%22crops%2Fdemo%2Dbutton%2D900%2Dpage%2Dbase.png%22%2C%22after%22%3A%22crops%2Fdemo%2Dbutton%2D900%2Dpage%2Dhead.png%22%2C%22width%22%3A900%2C%22height%22%3A640%7D%5D%7D -->

The Save button changes padding from `14px 28px` to `18px 32px` and background from teal to red. It is now 8px taller and 8px wider.

<img src="crops/demo-button-900-4-1-where.png" width="320" alt="Where on demo-button @ 900: Save button highlighted"><br><sub>Where: Save button on demo-button @ 900</sub>

| Before | After |
| --- | --- |
| <img src="crops/demo-button-900-4-before.png" width="340" alt="Before: the save button"> | <img src="crops/demo-button-900-4-after.png" width="340" alt="After: the save button"> |

<details>
<summary>Show the CSS</summary>

| Property | Before | After |
| --- | --- | --- |
| `padding` (8 longhands) | `14px 28px` | `18px 32px` |
| `background-color` | `rgb(20, 184, 166)` | `rgb(220, 38, 38)` |

</details>
<!-- styleproof-section-end -->

_Nothing else — no other element or inventory changes in this compare._
<!-- styleproof-captured %7B%22v%22%3A1%2C%22pages%22%3A%5B%7B%22base%22%3A%22demo%2Dbutton%22%2C%22widths%22%3A%5B900%5D%2C%22states%22%3A%5B%22hover%22%2C%22focus%22%2C%22active%22%2C%22checked%22%2C%22disabled%22%2C%22placeholder%2Dshown%22%5D%7D%5D%2C%22recipes%22%3A%5B%5D%2C%22rules%22%3A%5B%5D%7D -->
