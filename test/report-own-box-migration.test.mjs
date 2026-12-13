import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { reportFor } from './own-box-harness.mjs';
import { WRAP, scene } from './own-box-reference-fixture.mjs';

/**
 * #1569: a migration compare (structure included, which the digest hashes) tags no row as an
 * element's own, and the report's own diff must agree: for a width-only change captured with box
 * declarations, report.json's comparison counts and consistency verdict are main's, byte for byte.
 * The Card's own width and height change; its wrap, captured without Typed OM values, grows with it.
 */

/** A scene whose wrap has no Typed OM values: its height row is a size/position row with no proof. */
const withoutWrapProof = (map) => {
  delete map.elements[WRAP].computedValueStyle;
  return map;
};

// From a build of main 64fa08251, for this run with `migration: true`.
const MAIN =
  '{"comparison":{"rawCounts":{"dom":0,"style":8,"state":0},"reviewableCounts":{"dom":0,"style":8,"state":0},"newSurfaces":0,"removedSurfaces":0,"rawChangedSurfaces":1,"reviewableChangedSurfaces":1,"hasReviewableEvidence":true,"rawOnlyNoReviewable":false,"contentGeometryUncertain":false,"liveTextFreezeViolated":false,"incomparableSurfaces":0,"unprovenSurfaces":1,"requiredUnprovenSurfaces":0,"globalRequiredUnprovenSurfaces":0,"status":"unproven","requireStateIdentity":false,"blocksCertification":false,"counts":{"comparable":0,"incomparable":0,"unproven":1,"notRequired":0,"requiredUnproven":0,"globalRequiredUnproven":0}},"reportConsistency":{"ok":true,"reason":"aligned"}}';

test("#1569 migration: report.json's comparison and consistency for an own size change and its knock-on wrap are main's", (t) => {
  const out = reportFor(
    t,
    withoutWrapProof(scene({ evidence: true })),
    withoutWrapProof(scene({ evidence: true, cardWidth: 260, cardHeight: 60 })),
    { migration: true },
  );
  const json = JSON.parse(fs.readFileSync(path.join(out.root, 'out', 'report.json'), 'utf8'));
  assert.equal(JSON.stringify({ comparison: json.comparison, reportConsistency: json.reportConsistency }), MAIN);
});
