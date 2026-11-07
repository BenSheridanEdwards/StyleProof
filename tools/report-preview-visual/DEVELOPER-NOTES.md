# Developer notes (not part of the report)

Raw run evidence from each fixture report.json. None of it is shown in index.html or the
PR comment; the build refuses to write a report containing it (see REPORT_FORBIDDEN).
The product-state comparability flag is a suspected StyleProof bug under diagnosis in a
separate thread.

## s1-colour

- gateMode: `certify`
- comparability: `[{"surface":"index@1280","status":"unproven","required":false,"reason":"state-identity-missing"}]`
- sourceBinding: `{"status":"unverified","compatibility":"matched","before":{"expected":null,"observed":"e73f7e48ba812d6ff40ad8eaa63d7b9d9bad31e3","result":"unverified"},"after":{"expected":null,"observed":"2664bb9ef7dfc7ed5398804efa4afe9cd1827bdb","result":"unverified"}}`
- evidenceBinding: `{"version":1,"before":{"algorithm":"sha256","digest":"014b6e15eb30d7b9441e02545327e1fd35c79797d5bcfce99bff3fc63e563e38","fileCount":12,"mapCount":1,"byteCount":147402},"after":{"algorithm":"sha256","digest":"88521e5d9a19f2f019eaffcb9494b0209b4fd134913755835e5873e23d340793","fileCount":12,"mapCount":1,"byteCount":147410}}`
- reach.complete: `false`
- reach gap: `{"join":"J1","status":"unknown","kind":"not-built","reason":"changed stylesheets no capture served: StyleProof does not yet join the pull request's changed stylesheets with the sheets captures served, so a lazy route's or code-split chunk's changed CSS is not listed here","remedy":"add a surface that loads each changed stylesheet; a later Change Reach phase (#934) adds the join"}`
- reach gap: `{"join":"J2","status":"unmeasured","kind":"not-built","reason":"script execution is not joined to changed lines yet; navigation-window coverage includes transient loading code","remedy":"none yet: a later Change Reach phase (#934) adds it"}`
- reach gap: `{"join":"J3","status":"unmeasured","kind":"not-built","reason":"class-list deltas are not recorded yet","remedy":"none yet: a later Change Reach phase (#934) adds it"}`

## s2-spacing

- gateMode: `certify`
- comparability: `[{"surface":"index@1280","status":"unproven","required":false,"reason":"state-identity-missing"}]`
- sourceBinding: `{"status":"unverified","compatibility":"matched","before":{"expected":null,"observed":"e73f7e48ba812d6ff40ad8eaa63d7b9d9bad31e3","result":"unverified"},"after":{"expected":null,"observed":"cd9411e599fc41b1b59fc5cde7c3c4f729f693cd","result":"unverified"}}`
- evidenceBinding: `{"version":1,"before":{"algorithm":"sha256","digest":"014b6e15eb30d7b9441e02545327e1fd35c79797d5bcfce99bff3fc63e563e38","fileCount":12,"mapCount":1,"byteCount":147402},"after":{"algorithm":"sha256","digest":"a0b7477a0a75cc37eb9430275ed7ad24843353780df1676d7afc5c99f36d4e94","fileCount":12,"mapCount":1,"byteCount":147346}}`
- reach.complete: `false`
- reach gap: `{"join":"J1","status":"unknown","kind":"not-built","reason":"changed stylesheets no capture served: StyleProof does not yet join the pull request's changed stylesheets with the sheets captures served, so a lazy route's or code-split chunk's changed CSS is not listed here","remedy":"add a surface that loads each changed stylesheet; a later Change Reach phase (#934) adds the join"}`
- reach gap: `{"join":"J2","status":"unmeasured","kind":"not-built","reason":"script execution is not joined to changed lines yet; navigation-window coverage includes transient loading code","remedy":"none yet: a later Change Reach phase (#934) adds it"}`
- reach gap: `{"join":"J3","status":"unmeasured","kind":"not-built","reason":"class-list deltas are not recorded yet","remedy":"none yet: a later Change Reach phase (#934) adds it"}`

## s3-hover-focus

- gateMode: `certify`
- comparability: `[{"surface":"index@1280","status":"unproven","required":false,"reason":"state-identity-missing"}]`
- sourceBinding: `{"status":"unverified","compatibility":"matched","before":{"expected":null,"observed":"e73f7e48ba812d6ff40ad8eaa63d7b9d9bad31e3","result":"unverified"},"after":{"expected":null,"observed":"ae06a6bb30ba50f5ca6cc46d36fa64764b5c87f4","result":"unverified"}}`
- evidenceBinding: `{"version":1,"before":{"algorithm":"sha256","digest":"014b6e15eb30d7b9441e02545327e1fd35c79797d5bcfce99bff3fc63e563e38","fileCount":12,"mapCount":1,"byteCount":147402},"after":{"algorithm":"sha256","digest":"c1ade5eb395aeace0d1e53ace4513b2eab852afcda9df48d7ad246b633e018e2","fileCount":12,"mapCount":1,"byteCount":147340}}`
- reach.complete: `false`
- reach gap: `{"join":"J1","status":"unknown","kind":"not-built","reason":"changed stylesheets no capture served: StyleProof does not yet join the pull request's changed stylesheets with the sheets captures served, so a lazy route's or code-split chunk's changed CSS is not listed here","remedy":"add a surface that loads each changed stylesheet; a later Change Reach phase (#934) adds the join"}`
- reach gap: `{"join":"J2","status":"unmeasured","kind":"not-built","reason":"script execution is not joined to changed lines yet; navigation-window coverage includes transient loading code","remedy":"none yet: a later Change Reach phase (#934) adds it"}`
- reach gap: `{"join":"J3","status":"unmeasured","kind":"not-built","reason":"class-list deltas are not recorded yet","remedy":"none yet: a later Change Reach phase (#934) adds it"}`
