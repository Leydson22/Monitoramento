import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canManageAssets,
  canManageUsers,
  canViewEmailOutbox,
  escapeCsvCell,
  evaluateAssetStatus,
  formatDuration,
  getAssetStatusDisplay,
  isValidEmail,
  isValidIpOrHost,
  isValidLoginId,
  statusLabel,
  validateAssetInput,
  validateUserInput,
} from './validation';

test('RBAC permission matrix enforces 3 distinct access levels', () => {
  assert.equal(canManageUsers('admin'), true);
  assert.equal(canManageUsers('operador'), false);
  assert.equal(canManageUsers('monitoramento'), false);

  assert.equal(canManageAssets('admin'), true);
  assert.equal(canManageAssets('operador'), true);
  assert.equal(canManageAssets('monitoramento'), false);

  assert.equal(canViewEmailOutbox('admin'), true);
  assert.equal(canViewEmailOutbox('operador'), true);
  assert.equal(canViewEmailOutbox('monitoramento'), false);
});

test('IP and hostname validator rejects shell injection and malformed IPs', () => {
  assert.equal(isValidIpOrHost('192.168.10.25'), true);
  assert.equal(isValidIpOrHost('srv-erp01.empresa.local'), true);
  assert.equal(isValidIpOrHost('999.10.1.1'), false);
  assert.equal(isValidIpOrHost('192.168.1.1; rm -rf /'), false);
  assert.equal(isValidIpOrHost('10.0.0.1 && whoami'), false);
  assert.equal(isValidIpOrHost(''), false);
});

test('user input validation checks login_id, email, department, role and password', () => {
  assert.equal(isValidLoginId('carlos.noc'), true);
  assert.equal(isValidLoginId('ab'), false);
  assert.equal(isValidEmail('noc@empresa.com.br'), true);
  assert.equal(isValidEmail('invalido'), false);

  const valid = validateUserInput(
    {
      login_id: 'ana.redes',
      full_name: 'Ana Paula Silva',
      email: 'ana@empresa.com.br',
      department: 'Infraestrutura',
      role: 'monitoramento',
      password: 'SenhaSegura123',
    },
    true,
  );
  assert.equal(valid, null);

  const missingPassword = validateUserInput(
    {
      login_id: 'ana.redes',
      full_name: 'Ana Paula Silva',
      email: 'ana@empresa.com.br',
      department: 'Infraestrutura',
      role: 'monitoramento',
      password: '123',
    },
    true,
  );
  assert.ok(missingPassword?.includes('6 caracteres'));
});

test('asset input validation enforces alert_email when alert_mode includes email', () => {
  const errMissingEmail = validateAssetInput({
    name: 'IMP-FIN-01',
    asset_type: 'periferico',
    ip_address: '192.168.20.45',
    location: 'Financeiro',
    alert_mode: 'email',
    alert_email: '',
    check_interval_sec: 10,
  });
  assert.ok(errMissingEmail?.includes('e-mail'));

  const okScreenOnly = validateAssetInput({
    name: 'SW-CORE-01',
    asset_type: 'switch',
    ip_address: '10.0.0.1',
    location: 'Rack Principal',
    alert_mode: 'tela',
    alert_email: '',
    check_interval_sec: 5,
  });
  assert.equal(okScreenOnly, null);
});

test('evaluateAssetStatus distinguishes ping loss, server thresholds, and peripheral ping-only mode', () => {
  const pingLost = evaluateAssetStatus({
    assetType: 'periferico',
    pingOk: false,
    pingMs: null,
    cpuUsage: null,
    tempC: null,
    cpuThreshold: 85,
    tempThreshold: 75,
    pingThresholdMs: 120,
  });
  assert.equal(pingLost.status, 'offline');
  assert.ok(pingLost.alertReason?.includes('ping'));

  const hotServer = evaluateAssetStatus({
    assetType: 'servidor',
    pingOk: true,
    pingMs: 12,
    cpuUsage: 92,
    tempC: 81,
    cpuThreshold: 85,
    tempThreshold: 75,
    pingThresholdMs: 100,
  });
  assert.equal(hotServer.status, 'alerta');
  assert.ok(hotServer.alertReason?.includes('CPU'));
  assert.ok(hotServer.alertReason?.includes('Temperatura'));

  const healthyPeripheral = evaluateAssetStatus({
    assetType: 'periferico',
    pingOk: true,
    pingMs: 8.4,
    cpuUsage: 99, // ignored for peripherals
    tempC: 99,
    cpuThreshold: 85,
    tempThreshold: 75,
    pingThresholdMs: 120,
  });
  assert.equal(healthyPeripheral.status, 'online');
});

test('formatDuration and escapeCsvCell handle edge cases safely', () => {
  assert.equal(formatDuration(null), 'Em andamento');
  assert.equal(formatDuration(45), '45s');
  assert.equal(formatDuration(135), '2m 15s');
  assert.equal(formatDuration(3720), '1h 2m');

  assert.equal(escapeCsvCell('=CMD()'), `"'=CMD()"`);
  assert.equal(escapeCsvCell('Normal "log"'), `\"Normal \"\"log\"\"\"`);
});

test('getAssetStatusDisplay and statusLabel map online, alerta, and offline to green/yellow/red states', () => {
  assert.deepEqual(getAssetStatusDisplay('online'), {
    tone: 'green',
    label: 'OK',
    description: 'OK — Ativo respondendo normalmente',
  });
  assert.deepEqual(getAssetStatusDisplay('alerta'), {
    tone: 'yellow',
    label: 'Latência alta',
    description: 'Latência alta ou alerta de telemetria',
  });
  assert.deepEqual(getAssetStatusDisplay('offline'), {
    tone: 'red',
    label: 'Sem ping e sem acesso',
    description: 'Sem ping e sem acesso',
  });

  assert.equal(statusLabel('online'), 'OK');
  assert.equal(statusLabel('alerta'), 'Latência alta');
  assert.equal(statusLabel('offline'), 'Sem ping e sem acesso');
});

