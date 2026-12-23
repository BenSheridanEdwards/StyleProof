import assert from 'node:assert/strict';
import test from 'node:test';
import {
  decodeSpecPathEnv,
  encodeSpecPath,
  SPEC_PATH_ENV,
  validateRepoRelativeSpecPath,
} from '../bin/spec-path-env.mjs';

test('spec path environment round-trips hostile Unicode and shell syntax as data', () => {
  const path = "tests/${{ github.token }}/$()`'\u2028proof.spec.ts";
  const encoded = encodeSpecPath(path);
  assert.match(encoded, /^[A-Za-z0-9+/]+=*$/);
  assert.equal(decodeSpecPathEnv({ [SPEC_PATH_ENV]: encoded }), path);
});

test('spec path environment rejects malformed base64, invalid UTF-8, repository escapes, and oversized values', () => {
  assert.throws(() => decodeSpecPathEnv({ [SPEC_PATH_ENV]: '${{ nope }}' }), /not valid base64/);
  assert.throws(() => decodeSpecPathEnv({ [SPEC_PATH_ENV]: 'YR==' }), /canonical base64/);
  assert.throws(() => decodeSpecPathEnv({ [SPEC_PATH_ENV]: '/w==' }), /not valid UTF-8/);
  assert.throws(() => validateRepoRelativeSpecPath('../outside.spec.ts'), /inside the repository/);
  assert.throws(() => validateRepoRelativeSpecPath('/tmp/outside.spec.ts'), /inside the repository/);
  for (const drivePath of ['C:../outside.spec.ts', 'C:..\\outside.spec.ts', 'D:proof.spec.ts']) {
    assert.throws(() => validateRepoRelativeSpecPath(drivePath), /inside the repository/);
  }
  assert.equal(validateRepoRelativeSpecPath('a'.repeat(4096)), 'a'.repeat(4096));
  assert.throws(() => validateRepoRelativeSpecPath('a'.repeat(4097)), /4096 UTF-8 bytes/);
});
