#!/usr/bin/env node
// Present reach remediation evidence; capture/gate integration is separate.
import fs from 'node:fs';
import { auditReach, readReachAckFile, reachKey } from '../dist/reach-ledger.js';

const args = process.argv.slice(2);
if (args.includes('--help')) {
  console.log(
    'usage: styleproof reach --json [receipt.json]\nReads { units } remediation evidence from a file or stdin.',
  );
} else {
  try {
    if (args[0] !== '--json' || args.length > 2) throw new Error('usage: styleproof reach --json [receipt.json]');
    const receipt = JSON.parse(fs.readFileSync(args[1] ?? 0, 'utf8'));
    if (Array.isArray(receipt.cases))
      receipt.units = receipt.cases.flatMap((c) =>
        Object.entries(c.scenarios).flatMap(([scenario, result]) =>
          (result.evidence ?? []).map((unit) => ({ ...unit, case: c.id, scenario })),
        ),
      );
    if (!Array.isArray(receipt.units)) throw new Error('reach receipt must contain a units array');
    const acknowledgements = readReachAckFile();
    const units = receipt.units.map((unit) => {
      if (typeof unit.text !== 'string' || typeof unit.status !== 'string')
        throw new Error('reach unit requires source text and status');
      const key = reachKey(unit.file, unit.text);
      return {
        ...unit,
        guardingCondition: unit.guardingCondition ?? guardingCondition(unit),
        enclosingSurfaces: unit.enclosingSurfaces ?? unit.surfaces ?? [],
        key,
        acknowledged: Boolean(acknowledgements[key]),
        ...(acknowledgements[key] ? { acknowledgement: acknowledgements[key] } : {}),
      };
    });
    const audit = auditReach(
      units.filter((unit) => unit.status !== 'reached').map((unit) => unit.key),
      acknowledgements,
    );
    console.log(JSON.stringify({ version: 1, units, audit }, null, 2));
  } catch (error) {
    console.error(`styleproof reach: ${error.message}`);
    process.exitCode = 2;
  }
}

// Source and classifier keys describe the blocked branch; surface names describe execution.
function guardingCondition(unit) {
  const media = (unit.key ?? '').match(/@media[^>]+/);
  if (media) return media[0].trim();
  const source = unit.source ?? unit.text;
  const branch = unit.text.match(/(?:probe\.)?status\s*===?[^?;]+|probe\.fault[^&;]*/);
  if (branch) return branch[0].trim();
  const selector = (unit.selector ?? '').replace(/^\./, '').split(/[ .:#]/)[0];
  if (source.includes('probe.fault') && /fault|alert|card|probe|collision/i.test(selector))
    return 'probe.fault && h(FaultOverlay)';
  if (source.includes('status') && /badge|tone/.test(selector)) return "status === 'ok' : status=bad branch";
  return unit.text;
}
