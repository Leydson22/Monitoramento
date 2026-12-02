import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildHtmlEmail,
  formatSmtpError,
  isResolvedConfigReady,
  validateSmtpPayload,
  type ResolvedSmtpConfig,
} from './emailService';

test('isResolvedConfigReady checks enabled state, host, port, and credentials', () => {
  const base: ResolvedSmtpConfig = {
    enabled: true,
    host: 'smtp.gmail.com',
    port: 587,
    secure: false,
    user: 'alerta@empresa.com',
    pass: 'abcd efgh ijkl mnop',
    from_email: 'alerta@empresa.com',
    reject_unauthorized: true,
    source: 'database',
    updated_at: null,
  };
  assert.equal(isResolvedConfigReady(base), true);
  assert.equal(isResolvedConfigReady({ ...base, enabled: false }), false);
  assert.equal(isResolvedConfigReady({ ...base, host: '' }), false);
  assert.equal(isResolvedConfigReady({ ...base, pass: '' }), false);
  // Internal unauthenticated relay (user empty) is allowed
  assert.equal(isResolvedConfigReady({ ...base, user: '', pass: '' }), true);
});

test('validateSmtpPayload validates host, port, password requirement, and sender email', () => {
  assert.equal(
    validateSmtpPayload(
      {
        enabled: true,
        host: 'smtp.gmail.com',
        port: 587,
        secure: false,
        user: 'noc@empresa.com',
        pass: 'segredo123',
        from_email: 'noc@empresa.com',
        reject_unauthorized: true,
      },
      false,
    ),
    null,
  );

  // Missing password when user is set and no stored pass
  const missingPass = validateSmtpPayload(
    {
      enabled: true,
      host: 'smtp.gmail.com',
      port: 587,
      secure: false,
      user: 'noc@empresa.com',
      pass: '',
      from_email: 'noc@empresa.com',
      reject_unauthorized: true,
    },
    false,
  );
  assert.ok(missingPass && missingPass.includes('senha'));

  // Keeping existing saved password is valid
  assert.equal(
    validateSmtpPayload(
      {
        enabled: true,
        host: 'smtp.gmail.com',
        port: 587,
        secure: false,
        user: 'noc@empresa.com',
        pass: '',
        from_email: 'noc@empresa.com',
        reject_unauthorized: true,
      },
      true,
    ),
    null,
  );

  // Invalid port
  const badPort = validateSmtpPayload(
    {
      enabled: true,
      host: 'smtp.gmail.com',
      port: 70000,
      secure: false,
      user: '',
      from_email: 'noc@empresa.com',
      reject_unauthorized: true,
    },
    false,
  );
  assert.ok(badPort && badPort.includes('porta'));
});

test('formatSmtpError translates common Gmail, TLS, and network failures into PT-BR hints', () => {
  const gmailErr = Object.assign(
    new Error('Invalid login: 535-5.7.8 Username and Password not accepted (gmail BadCredentials)'),
    { code: 'EAUTH', responseCode: 535 },
  );
  assert.match(formatSmtpError(gmailErr), /Senha de App/i);

  const tlsErr = new Error('write EPROTO: ssl routines:wrong version number');
  assert.match(formatSmtpError(tlsErr), /porta 465/i);

  const refErr = Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:587'), {
    code: 'ECONNREFUSED',
  });
  assert.match(formatSmtpError(refErr), /Conexão recusada/i);
});

test('buildHtmlEmail escapes HTML entities safely', () => {
  const html = buildHtmlEmail('Alerta <script>', 'Linha 1\n<b>IP 10.0.0.1</b>');
  assert.ok(html.includes('&lt;script&gt;'));
  assert.ok(html.includes('&lt;b&gt;IP 10.0.0.1&lt;/b&gt;'));
  assert.ok(html.includes('<br />'));
});
