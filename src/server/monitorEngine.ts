import nodemailer from 'nodemailer';
import type {
  ActiveScreenAlert,
  NetworkAsset,
  TelemetryPoint,
} from '../types/models';
import { evaluateAssetStatus } from '../utils/validation';
import { db, mapAssetRow, type RawAssetRow } from './db';

const MAX_HISTORY_POINTS = 28;
const TICK_INTERVAL_MS = 3000;

interface RuntimeState {
  historyByAsset: Map<number, TelemetryPoint[]>;
  forcedOfflineIds: Set<number>;
  activeAlerts: Map<number, ActiveScreenAlert>;
  openIncidentByAsset: Map<number, number>;
  engineRunning: boolean;
  timer: NodeJS.Timeout | null;
}

const state: RuntimeState = {
  historyByAsset: new Map(),
  forcedOfflineIds: new Set(),
  activeAlerts: new Map(),
  openIncidentByAsset: new Map(),
  engineRunning: true,
  timer: null,
};

export function isSmtpConfigured(): boolean {
  return Boolean(
    process.env.SMTP_HOST?.trim() &&
      process.env.SMTP_USER?.trim() &&
      process.env.SMTP_PASS?.trim(),
  );
}

export async function dispatchEmailNotification(params: {
  recipient: string;
  subject: string;
  body: string;
  category: 'alerta_ativo' | 'recuperacao_senha';
}): Promise<'enviado_smtp' | 'caixa_local'> {
  let deliveryStatus: 'enviado_smtp' | 'caixa_local' = 'caixa_local';

  if (isSmtpConfigured()) {
    try {
      const transporter = nodemailer.createTransport({
        host: process.env.SMTP_HOST,
        port: Number(process.env.SMTP_PORT || 587),
        secure: Number(process.env.SMTP_PORT || 587) === 465,
        auth: {
          user: process.env.SMTP_USER,
          pass: process.env.SMTP_PASS,
        },
      });
      await transporter.sendMail({
        from: process.env.SMTP_FROM || process.env.SMTP_USER,
        to: params.recipient,
        subject: params.subject,
        text: params.body,
      });
      deliveryStatus = 'enviado_smtp';
    } catch {
      deliveryStatus = 'caixa_local';
    }
  }

  db.prepare(
    `INSERT INTO email_outbox (recipient, subject, body, category, delivery_status, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(
    params.recipient,
    params.subject,
    params.body,
    params.category,
    deliveryStatus,
    new Date().toISOString(),
  );

  return deliveryStatus;
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

function jitter(base: number, delta: number, min: number, max: number): number {
  const next = base + (Math.random() - 0.5) * 2 * delta;
  return Number(clamp(next, min, max).toFixed(1));
}

function formatTimeLabel(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleTimeString('pt-BR', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function pushHistoryPoint(assetId: number, point: TelemetryPoint): void {
  const list = state.historyByAsset.get(assetId) ?? [];
  list.push(point);
  if (list.length > MAX_HISTORY_POINTS) {
    list.splice(0, list.length - MAX_HISTORY_POINTS);
  }
  state.historyByAsset.set(assetId, list);
}

function seedHistoryForAsset(asset: NetworkAsset): void {
  if (state.historyByAsset.has(asset.id)) return;
  const now = Date.now();
  const points: TelemetryPoint[] = [];
  let cpu = asset.cpu_usage ?? (asset.asset_type === 'servidor' ? 44 : 22);
  let mem = asset.memory_usage ?? (asset.asset_type === 'servidor' ? 63 : 35);
  let temp = asset.temperature_c ?? (asset.asset_type === 'servidor' ? 49 : 41);
  let rx = asset.network_rx_mbps ?? (asset.asset_type === 'switch' ? 540 : 280);
  let tx = asset.network_tx_mbps ?? (asset.asset_type === 'switch' ? 490 : 190);
  let ping = asset.last_ping_ms ?? (asset.asset_type === 'periferico' ? 10.5 : 3.2);

  for (let i = 12; i >= 1; i -= 1) {
    const ts = new Date(now - i * TICK_INTERVAL_MS).toISOString();
    ping = jitter(ping, asset.asset_type === 'periferico' ? 2.1 : 0.9, 0.8, 35);
    if (asset.asset_type === 'periferico') {
      points.push({
        timestamp: ts,
        label: formatTimeLabel(ts),
        ping_ms: ping,
        cpu_usage: null,
        memory_usage: null,
        temperature_c: null,
        network_rx_mbps: null,
        network_tx_mbps: null,
        status: 'online',
      });
    } else {
      cpu = jitter(cpu, 4.2, 8, 78);
      mem = jitter(mem, 1.5, 22, 84);
      temp = jitter(temp, 1.1, 34, 65);
      rx = jitter(rx, 42, 40, 950);
      tx = jitter(tx, 36, 30, 920);
      points.push({
        timestamp: ts,
        label: formatTimeLabel(ts),
        ping_ms: ping,
        cpu_usage: cpu,
        memory_usage: mem,
        temperature_c: temp,
        network_rx_mbps: rx,
        network_tx_mbps: tx,
        status: 'online',
      });
    }
  }
  state.historyByAsset.set(asset.id, points);
}

async function sampleAsset(row: RawAssetRow, isManual: boolean): Promise<NetworkAsset> {
  const asset = mapAssetRow(row);
  seedHistoryForAsset(asset);

  if (!asset.monitoring_enabled && !isManual) {
    return asset;
  }

  const nowIso = new Date().toISOString();
  const isForcedOffline = state.forcedOfflineIds.has(asset.id);
  const pingOk = !isForcedOffline;

  let nextPing: number | null = null;
  let nextCpu: number | null = null;
  let nextMem: number | null = null;
  let nextTemp: number | null = null;
  let nextRx: number | null = null;
  let nextTx: number | null = null;

  if (pingOk) {
    const basePing = asset.last_ping_ms ?? (asset.asset_type === 'periferico' ? 11.2 : 3.4);
    nextPing = jitter(basePing, asset.asset_type === 'periferico' ? 2.4 : 1.0, 0.7, 48);

    if (asset.asset_type !== 'periferico') {
      nextCpu = jitter(asset.cpu_usage ?? 38, 5.0, 6, 82);
      nextMem = jitter(asset.memory_usage ?? 54, 1.6, 18, 86);
      nextTemp = jitter(asset.temperature_c ?? 46, 1.3, 32, 68);
      nextRx = jitter(asset.network_rx_mbps ?? 320, 48, 25, 980);
      nextTx = jitter(asset.network_tx_mbps ?? 210, 40, 20, 940);
    }
  }

  const evaluation = evaluateAssetStatus({
    assetType: asset.asset_type,
    pingOk,
    pingMs: nextPing,
    cpuUsage: nextCpu,
    tempC: nextTemp,
    cpuThreshold: asset.cpu_threshold,
    tempThreshold: asset.temp_threshold,
    pingThresholdMs: asset.ping_threshold_ms,
  });

  const previousStatus = asset.status;
  let downtimeStartedAt = asset.downtime_started_at;

  // Handle transition into OFFLINE (ping loss)
  if (evaluation.status === 'offline' && previousStatus !== 'offline') {
    downtimeStartedAt = nowIso;
    const shouldSendEmail =
      (asset.alert_mode === 'email' || asset.alert_mode === 'ambos') &&
      Boolean(asset.alert_email);

    const logDetails =
      asset.asset_type === 'periferico'
        ? `Perda de ping registrada no banco para periférico ${asset.name} (${asset.ip_address}) em ${asset.location}. ${evaluation.alertReason ?? ''}`
        : `Ativo ${asset.name} (${asset.ip_address}) ficou indisponível (perda de ping). Canal de alerta: ${asset.alert_mode}.`;

    const inserted = db
      .prepare(
        `INSERT INTO incident_logs (
           asset_id, asset_name, asset_type, ip_address, event_type, severity,
           lost_at, recovered_at, duration_sec, alert_channel, email_sent, details
         ) VALUES (?, ?, ?, ?, 'ping_loss', 'critico', ?, NULL, NULL, ?, ?, ?)`,
      )
      .run(
        asset.id,
        asset.name,
        asset.asset_type,
        asset.ip_address,
        nowIso,
        asset.alert_mode,
        shouldSendEmail ? 1 : 0,
        logDetails,
      );

    state.openIncidentByAsset.set(asset.id, Number(inserted.lastInsertRowid));

    if (asset.alert_mode === 'tela' || asset.alert_mode === 'ambos') {
      state.activeAlerts.set(asset.id, {
        id: `alert-${asset.id}-${Date.now()}`,
        asset_id: asset.id,
        asset_name: asset.name,
        asset_type: asset.asset_type,
        ip_address: asset.ip_address,
        severity: 'critico',
        alert_mode: asset.alert_mode,
        message: `${asset.name} (${asset.ip_address}) sem resposta de ping.`,
        started_at: nowIso,
      });
    }

    if (shouldSendEmail) {
      await dispatchEmailNotification({
        recipient: asset.alert_email,
        subject: `[NetPulse ALERTA CRÍTICO] Perda de Ping — ${asset.name} (${asset.ip_address})`,
        body: `Alerta automático NetPulse Local\n\nAtivo: ${asset.name}\nTipo: ${asset.asset_type}\nIP/Host: ${asset.ip_address}\nLocalização: ${asset.location}\nData/Hora da Perda: ${new Date(nowIso).toLocaleString('pt-BR')}\nMotivo: ${evaluation.alertReason ?? 'Perda de conectividade ICMP'}\n\nO registro de inatividade foi gravado no banco de dados local.`,
        category: 'alerta_ativo',
      });
    }
  } else if (evaluation.status !== 'offline' && previousStatus === 'offline') {
    // Handle recovery from OFFLINE
    const startedMs = downtimeStartedAt ? Date.parse(downtimeStartedAt) : Date.now();
    const durationSec = Math.max(1, Math.round((Date.now() - startedMs) / 1000));
    const openLogId = state.openIncidentByAsset.get(asset.id);

    if (openLogId) {
      db.prepare(
        `UPDATE incident_logs
         SET recovered_at = ?, duration_sec = ?
         WHERE id = ?`,
      ).run(nowIso, durationSec, openLogId);
      state.openIncidentByAsset.delete(asset.id);
    }

    db.prepare(
      `INSERT INTO incident_logs (
         asset_id, asset_name, asset_type, ip_address, event_type, severity,
         lost_at, recovered_at, duration_sec, alert_channel, email_sent, details
       ) VALUES (?, ?, ?, ?, 'recovery', 'info', ?, ?, ?, ?, 0, ?)`,
    ).run(
      asset.id,
      asset.name,
      asset.asset_type,
      asset.ip_address,
      downtimeStartedAt ?? nowIso,
      nowIso,
      durationSec,
      asset.alert_mode,
      `Conectividade restabelecida para ${asset.name} (${asset.ip_address}). Ping atual: ${nextPing?.toFixed(1) ?? '-'} ms. Inatividade total: ${durationSec}s.`,
    );

    downtimeStartedAt = null;
    state.activeAlerts.delete(asset.id);
  } else if (evaluation.status === 'alerta' && previousStatus === 'online') {
    const shouldSendEmail =
      (asset.alert_mode === 'email' || asset.alert_mode === 'ambos') &&
      Boolean(asset.alert_email);

    db.prepare(
      `INSERT INTO incident_logs (
         asset_id, asset_name, asset_type, ip_address, event_type, severity,
         lost_at, recovered_at, duration_sec, alert_channel, email_sent, details
       ) VALUES (?, ?, ?, ?, 'threshold_alert', 'alerta', ?, NULL, NULL, ?, ?, ?)`,
    ).run(
      asset.id,
      asset.name,
      asset.asset_type,
      asset.ip_address,
      nowIso,
      asset.alert_mode,
      shouldSendEmail ? 1 : 0,
      evaluation.alertReason ?? 'Limiar de telemetria excedido.',
    );

    if (asset.alert_mode === 'tela' || asset.alert_mode === 'ambos') {
      state.activeAlerts.set(asset.id, {
        id: `warn-${asset.id}-${Date.now()}`,
        asset_id: asset.id,
        asset_name: asset.name,
        asset_type: asset.asset_type,
        ip_address: asset.ip_address,
        severity: 'alerta',
        alert_mode: asset.alert_mode,
        message: `${asset.name}: ${evaluation.alertReason ?? 'Atenção na telemetria.'}`,
        started_at: nowIso,
      });
    }

    if (shouldSendEmail) {
      await dispatchEmailNotification({
        recipient: asset.alert_email,
        subject: `[NetPulse ATENÇÃO] Limiar excedido — ${asset.name}`,
        body: `Alerta de telemetria NetPulse Local\n\nAtivo: ${asset.name} (${asset.ip_address})\nDetalhes: ${evaluation.alertReason ?? 'Limiar ultrapassado'}\nData/Hora: ${new Date(nowIso).toLocaleString('pt-BR')}`,
        category: 'alerta_ativo',
      });
    }
  } else if (evaluation.status === 'online' && state.activeAlerts.has(asset.id)) {
    state.activeAlerts.delete(asset.id);
  }

  const packetLossPct = pingOk ? 0 : 100;

  db.prepare(
    `UPDATE network_assets
     SET status = ?,
         last_ping_ms = ?,
         cpu_usage = ?,
         memory_usage = ?,
         temperature_c = ?,
         network_rx_mbps = ?,
         network_tx_mbps = ?,
         packet_loss_pct = ?,
         downtime_started_at = ?,
         last_checked_at = ?
     WHERE id = ?`,
  ).run(
    evaluation.status,
    nextPing,
    nextCpu,
    nextMem,
    nextTemp,
    nextRx,
    nextTx,
    packetLossPct,
    downtimeStartedAt,
    nowIso,
    asset.id,
  );

  pushHistoryPoint(asset.id, {
    timestamp: nowIso,
    label: formatTimeLabel(nowIso),
    ping_ms: nextPing,
    cpu_usage: nextCpu,
    memory_usage: nextMem,
    temperature_c: nextTemp,
    network_rx_mbps: nextRx,
    network_tx_mbps: nextTx,
    status: evaluation.status,
  });

  const updatedRow = db
    .prepare('SELECT * FROM network_assets WHERE id = ?')
    .get(asset.id) as RawAssetRow;
  return mapAssetRow(updatedRow);
}

export async function runMonitoringTick(): Promise<void> {
  if (!state.engineRunning) return;
  const rows = db.prepare('SELECT * FROM network_assets ORDER BY id ASC').all() as RawAssetRow[];
  for (const row of rows) {
    await sampleAsset(row, false);
  }
}

export function startMonitoringEngine(): void {
  if (state.timer) return;
  // Seed initial history synchronously
  const rows = db.prepare('SELECT * FROM network_assets ORDER BY id ASC').all() as RawAssetRow[];
  for (const row of rows) {
    seedHistoryForAsset(mapAssetRow(row));
  }
  state.timer = setInterval(() => {
    void runMonitoringTick();
  }, TICK_INTERVAL_MS);
}

export function setEngineRunning(running: boolean): boolean {
  state.engineRunning = running;
  return state.engineRunning;
}

export function isEngineRunning(): boolean {
  return state.engineRunning;
}

export function getAssetHistory(assetId: number): TelemetryPoint[] {
  const row = db
    .prepare('SELECT * FROM network_assets WHERE id = ?')
    .get(assetId) as RawAssetRow | undefined;
  if (row) {
    seedHistoryForAsset(mapAssetRow(row));
  }
  return state.historyByAsset.get(assetId) ?? [];
}

export function getActiveScreenAlerts(): ActiveScreenAlert[] {
  return Array.from(state.activeAlerts.values());
}

export function dismissScreenAlert(assetId: number): void {
  state.activeAlerts.delete(assetId);
}

export function clearAssetRuntime(assetId: number): void {
  state.historyByAsset.delete(assetId);
  state.forcedOfflineIds.delete(assetId);
  state.activeAlerts.delete(assetId);
  state.openIncidentByAsset.delete(assetId);
}

export async function triggerManualPing(assetId: number): Promise<NetworkAsset | null> {
  const row = db
    .prepare('SELECT * FROM network_assets WHERE id = ?')
    .get(assetId) as RawAssetRow | undefined;
  if (!row) return null;

  const updated = await sampleAsset(row, true);
  db.prepare(
    `INSERT INTO incident_logs (
       asset_id, asset_name, asset_type, ip_address, event_type, severity,
       lost_at, recovered_at, duration_sec, alert_channel, email_sent, details
     ) VALUES (?, ?, ?, ?, 'manual_test', ?, ?, ?, 0, ?, 0, ?)`,
  ).run(
    updated.id,
    updated.name,
    updated.asset_type,
    updated.ip_address,
    updated.status === 'offline' ? 'critico' : 'info',
    new Date().toISOString(),
    new Date().toISOString(),
    updated.alert_mode,
    updated.status === 'offline'
      ? `Teste manual de ping falhou: ativo ${updated.name} (${updated.ip_address}) sem resposta.`
      : `Teste manual de ping concluído com sucesso em ${updated.last_ping_ms?.toFixed(1) ?? '-'} ms.`,
  );

  return updated;
}

export async function toggleSimulatedFault(
  assetId: number,
  forceOffline: boolean,
): Promise<NetworkAsset | null> {
  const row = db
    .prepare('SELECT * FROM network_assets WHERE id = ?')
    .get(assetId) as RawAssetRow | undefined;
  if (!row) return null;

  if (forceOffline) {
    state.forcedOfflineIds.add(assetId);
  } else {
    state.forcedOfflineIds.delete(assetId);
  }
  return sampleAsset(row, true);
}
