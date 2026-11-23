import test from 'node:test';
import assert from 'node:assert/strict';
import {
  generateRecoveryCode,
  hashPassword,
  hashRecoveryCode,
  signSessionToken,
  verifyPassword,
  verifyRecoveryCode,
  verifySessionToken,
} from './authLogic';

test('scrypt password hashing verifies correct passwords and rejects wrong ones', () => {
  const hash = hashPassword('Admin@2026!');
  assert.ok(hash.includes(':'));
  assert.equal(verifyPassword('Admin@2026!', hash), true);
  assert.equal(verifyPassword('WrongPassword', hash), false);
  assert.equal(verifyPassword('Admin@2026!', 'malformed-hash'), false);
});

test('HMAC bearer tokens verify payload and reject tampering or expiration', () => {
  const secret = 'test-signing-secret-at-least-32-chars-long';
  const token = signSessionToken({ uid: 1, login_id: 'admin', role: 'admin' }, secret, 60_000);

  const verified = verifySessionToken(token, secret);
  assert.ok(verified);
  assert.equal(verified.uid, 1);
  assert.equal(verified.login_id, 'admin');
  assert.equal(verified.role, 'admin');

  // Tampered payload
  const [, sig] = token.split('.');
  const fakePayload = Buffer.from(
    JSON.stringify({ uid: 1, login_id: 'admin', role: 'admin', exp: Date.now() + 999999 }),
  ).toString('base64url');
  assert.equal(verifySessionToken(`${fakePayload}.${sig}`, secret), null);

  // Wrong secret
  assert.equal(verifySessionToken(token, 'another-secret-value-different'), null);

  // Expired token
  const expired = signSessionToken({ uid: 2, login_id: 'noc', role: 'monitoramento' }, secret, -1000);
  assert.equal(verifySessionToken(expired, secret), null);
});

test('6-digit recovery code generation and verification work reliably', () => {
  const code = generateRecoveryCode();
  assert.match(code, /^\d{6}$/);
  const salt = 'reset-salt-123';
  const digest = hashRecoveryCode(code, salt);
  assert.equal(verifyRecoveryCode(code, salt, digest), true);
  assert.equal(verifyRecoveryCode('000000', salt, digest), code === '000000');
});
