import test from 'node:test';
import assert from 'node:assert/strict';
import { isLocalHostTarget, parsePingOutput, parseWindowsSensorJson } from './networkProbe';

test('parsePingOutput parses Windows PT-BR reachable sub-millisecond reply', () => {
  const output = `
Disparando 127.0.0.1 com 32 bytes de dados:
Resposta de 127.0.0.1: bytes=32 tempo<1ms TTL=128

Estatisticas do Ping para 127.0.0.1:
    Pacotes: Enviados = 1, Recebidos = 1, Perdidos = 0 (0% de perda),
`;
  const res = parsePingOutput(output, 0, 'win32', 14.2);
  assert.equal(res.reachable, true);
  assert.equal(res.pingMs, 0.5);
  assert.equal(res.packetLossPct, 0);
});

test('parsePingOutput parses Windows PT-BR reachable reply with ms latency', () => {
  const output = `
Disparando 192.168.1.1 com 32 bytes de dados:
Resposta de 192.168.1.1: bytes=32 tempo=14ms TTL=64

Estatisticas do Ping para 192.168.1.1:
    Pacotes: Enviados = 1, Recebidos = 1, Perdidos = 0 (0% de perda),
`;
  const res = parsePingOutput(output, 0, 'win32', 20);
  assert.equal(res.reachable, true);
  assert.equal(res.pingMs, 14);
  assert.equal(res.packetLossPct, 0);
});

test('parsePingOutput detects Windows unreachable host even when exitCode is 0', () => {
  const output = `
Disparando 192.168.1.250 com 32 bytes de dados:
Resposta de 192.168.1.10: Host de destino inacessivel.

Estatisticas do Ping para 192.168.1.250:
    Pacotes: Enviados = 1, Recebidos = 1, Perdidos = 0 (0% de perda),
`;
  const res = parsePingOutput(output, 0, 'win32', 1200);
  assert.equal(res.reachable, false);
  assert.equal(res.pingMs, null);
  assert.equal(res.packetLossPct, 100);
});

test('parsePingOutput detects Windows request timed out', () => {
  const output = `
Disparando 192.0.2.1 com 32 bytes de dados:
Esgotado o tempo limite do pedido.

Estatisticas do Ping para 192.0.2.1:
    Pacotes: Enviados = 1, Recebidos = 0, Perdidos = 1 (100% de perda),
`;
  const res = parsePingOutput(output, 1, 'win32', 1500);
  assert.equal(res.reachable, false);
  assert.equal(res.pingMs, null);
  assert.equal(res.packetLossPct, 100);
});

test('parsePingOutput parses Linux reachable and unreachable outputs', () => {
  const okOutput = `
PING 8.8.8.8 (8.8.8.8) 56(84) bytes of data.
64 bytes from 8.8.8.8: icmp_seq=1 ttl=117 time=12.4 ms

--- 8.8.8.8 ping statistics ---
1 packets transmitted, 1 received, 0% packet loss, time 0ms
`;
  const ok = parsePingOutput(okOutput, 0, 'linux', 15);
  assert.equal(ok.reachable, true);
  assert.equal(ok.pingMs, 12.4);
  assert.equal(ok.packetLossPct, 0);

  const failOutput = `
PING 192.0.2.1 (192.0.2.1) 56(84) bytes of data.

--- 192.0.2.1 ping statistics ---
1 packets transmitted, 0 received, 100% packet loss, time 0ms
`;
  const fail = parsePingOutput(failOutput, 1, 'linux', 2000);
  assert.equal(fail.reachable, false);
  assert.equal(fail.pingMs, null);
  assert.equal(fail.packetLossPct, 100);
});

test('isLocalHostTarget identifies loopback addresses and rejects remote IPs', () => {
  assert.equal(isLocalHostTarget('127.0.0.1'), true);
  assert.equal(isLocalHostTarget('localhost'), true);
  assert.equal(isLocalHostTarget('8.8.8.8'), false);
});

test('parseWindowsSensorJson parses temperature and converts bytes/sec to Mbps', () => {
  const parsed = parseWindowsSensorJson('{"temp":48.6,"rxBps":1250000,"txBps":625000}');
  assert.equal(parsed.temperatureC, 48.6);
  assert.equal(parsed.networkRxMbps, 10);
  assert.equal(parsed.networkTxMbps, 5);

  const invalidTemp = parseWindowsSensorJson('{"temp":250,"rxBps":0,"txBps":0}');
  assert.equal(invalidTemp.temperatureC, null);
  assert.equal(invalidTemp.networkRxMbps, 0);
  assert.equal(invalidTemp.networkTxMbps, 0);
});
