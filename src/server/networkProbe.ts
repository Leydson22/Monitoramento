import { execFile } from 'child_process';
import fs from 'fs';
import os from 'os';
import { performance } from 'perf_hooks';
import { isValidIpOrHost } from '../utils/validation';

export interface ProbeResult {
  reachable: boolean;
  pingMs: number | null;
  packetLossPct: number;
  error?: string;
}

export interface LocalHostTelemetry {
  cpuUsage: number | null;
  memoryUsage: number | null;
  temperatureC: number | null;
  networkRxMbps: number | null;
  networkTxMbps: number | null;
}

function extractFailureReason(output: string): string {
  const normalized = output.replace(/\r/g, '').trim();
  if (/could not find host|n[aã]o p[oô]de encontrar o host|unknown host|name or service not known/i.test(normalized)) {
    return 'Hostname não resolvido na rede (DNS).';
  }
  if (/destination host unreachable|host de destino inacess[ií]vel|destination net unreachable/i.test(normalized)) {
    return 'Host de destino inacessível na rede local.';
  }
  if (/request timed out|esgotado o tempo limite|100(?:\.0)?%\s*(?:packet\s*)?loss|100%\s*de\s*perda/i.test(normalized)) {
    return 'Tempo limite esgotado (sem resposta de ping).';
  }
  if (/general failure|falha geral|transmit failed/i.test(normalized)) {
    return 'Falha de transmissão na interface de rede.';
  }
  return 'Sem resposta ICMP na rede.';
}

export function parsePingOutput(
  output: string,
  exitCode: number,
  platform: NodeJS.Platform,
  elapsedMs: number,
): ProbeResult {
  const safeElapsed = Math.max(0.5, Number(elapsedMs.toFixed(1)));

  if (platform === 'win32') {
    // No Windows, ping.exe pode retornar código 0 mesmo em "Host de destino inacessível".
    // Apenas uma resposta ICMP Echo Reply real contém "TTL=<número>".
    const hasReplyTtl = /TTL=\d+/i.test(output);
    if (!hasReplyTtl) {
      return {
        reachable: false,
        pingMs: null,
        packetLossPct: 100,
        error: extractFailureReason(output),
      };
    }

    const timeMatch = /(?:time|tempo)\s*([<=])\s*([\d.,]+)\s*ms/i.exec(output);
    let pingMs = safeElapsed;
    if (timeMatch) {
      const comparator = timeMatch[1];
      const rawNum = Number(timeMatch[2].replace(',', '.'));
      if (Number.isFinite(rawNum)) {
        pingMs = comparator === '<' && rawNum <= 1 ? 0.5 : Number(rawNum.toFixed(1));
      }
    }

    const lossMatch = /\((\d+)%\s*(?:de\s*perda|loss)/i.exec(output);
    const packetLossPct = lossMatch ? Number(lossMatch[1]) : 0;

    return {
      reachable: true,
      pingMs,
      packetLossPct: Number.isFinite(packetLossPct) ? packetLossPct : 0,
    };
  }

  // Linux / macOS / Unix ping
  const hasReply =
    exitCode === 0 &&
    (/(?:ttl=\d+|bytes from)/i.test(output) || /time\s*[<=]\s*[\d.]+\s*ms/i.test(output));

  if (!hasReply) {
    return {
      reachable: false,
      pingMs: null,
      packetLossPct: 100,
      error: extractFailureReason(output),
    };
  }

  const timeMatch = /time\s*([<=])\s*([\d.]+)\s*ms/i.exec(output);
  let pingMs = safeElapsed;
  if (timeMatch) {
    const comparator = timeMatch[1];
    const rawNum = Number(timeMatch[2]);
    if (Number.isFinite(rawNum)) {
      pingMs = comparator === '<' && rawNum <= 1 ? 0.5 : Number(rawNum.toFixed(1));
    }
  }

  const lossMatch = /(\d+(?:\.\d+)?)%\s*packet\s*loss/i.exec(output);
  const packetLossPct = lossMatch ? Math.round(Number(lossMatch[1])) : 0;

  return {
    reachable: true,
    pingMs,
    packetLossPct: Number.isFinite(packetLossPct) ? packetLossPct : 0,
  };
}

export function probeHost(target: string, timeoutMs = 1500): Promise<ProbeResult> {
  const trimmed = target.trim();
  if (!isValidIpOrHost(trimmed)) {
    return Promise.resolve({
      reachable: false,
      pingMs: null,
      packetLossPct: 100,
      error: 'Endereço IP ou hostname inválido.',
    });
  }

  const platform = process.platform;
  const clampedTimeout = Math.max(500, Math.min(5000, Math.round(timeoutMs)));
  const args =
    platform === 'win32'
      ? ['-n', '1', '-w', String(clampedTimeout), trimmed]
      : platform === 'darwin'
        ? ['-c', '1', '-W', String(clampedTimeout), trimmed]
        : ['-c', '1', '-W', String(Math.max(1, Math.ceil(clampedTimeout / 1000))), trimmed];

  const startedAt = performance.now();

  return new Promise<ProbeResult>((resolve) => {
    execFile(
      'ping',
      args,
      {
        timeout: clampedTimeout + 1500,
        windowsHide: true,
        maxBuffer: 64 * 1024,
      },
      (err, stdout, stderr) => {
        const elapsedMs = performance.now() - startedAt;
        const combined = `${stdout ?? ''}\n${stderr ?? ''}`;
        const exitCode =
          err && typeof (err as NodeJS.ErrnoException & { code?: number | string }).code === 'number'
            ? Number((err as unknown as { code: number }).code)
            : err
              ? 1
              : 0;

        resolve(parsePingOutput(combined, exitCode, platform, elapsedMs));
      },
    );
  });
}

function readCpuTotals(): { idle: number; total: number } {
  const cpus = os.cpus();
  let idle = 0;
  let total = 0;
  for (const cpu of cpus) {
    idle += cpu.times.idle;
    total +=
      cpu.times.user +
      cpu.times.nice +
      cpu.times.sys +
      cpu.times.idle +
      cpu.times.irq;
  }
  return { idle, total };
}

// Inicializa o baseline na carga do módulo para que a primeira coleta já retorne CPU real
let prevCpuSnapshot: { idle: number; total: number } = readCpuTotals();

export function isLocalHostTarget(target: string): boolean {
  const normalized = target.trim().toLowerCase();
  if (
    normalized === 'localhost' ||
    normalized === '127.0.0.1' ||
    normalized === '::1' ||
    normalized === os.hostname().toLowerCase()
  ) {
    return true;
  }

  const interfaces = os.networkInterfaces();
  for (const entries of Object.values(interfaces)) {
    if (!entries) continue;
    for (const info of entries) {
      if (info.address.toLowerCase() === normalized) {
        return true;
      }
    }
  }
  return false;
}

export function parseWindowsSensorJson(rawJson: string): {
  temperatureC: number | null;
  networkRxMbps: number | null;
  networkTxMbps: number | null;
} {
  try {
    const data = JSON.parse(rawJson.trim()) as {
      temp?: number | null;
      rxBps?: number | null;
      txBps?: number | null;
    };
    const tempVal =
      typeof data.temp === 'number' && Number.isFinite(data.temp) && data.temp >= 5 && data.temp <= 115
        ? Number(data.temp.toFixed(1))
        : null;
    const rxMbps =
      typeof data.rxBps === 'number' && Number.isFinite(data.rxBps) && data.rxBps >= 0
        ? Number(((data.rxBps * 8) / 1_000_000).toFixed(2))
        : null;
    const txMbps =
      typeof data.txBps === 'number' && Number.isFinite(data.txBps) && data.txBps >= 0
        ? Number(((data.txBps * 8) / 1_000_000).toFixed(2))
        : null;
    return {
      temperatureC: tempVal,
      networkRxMbps: rxMbps,
      networkTxMbps: txMbps,
    };
  } catch {
    return {
      temperatureC: null,
      networkRxMbps: null,
      networkTxMbps: null,
    };
  }
}

let cachedExtraSensors: {
  temperatureC: number | null;
  networkRxMbps: number | null;
  networkTxMbps: number | null;
  fetchedAt: number;
} = {
  temperatureC: null,
  networkRxMbps: null,
  networkTxMbps: null,
  fetchedAt: 0,
};
let extraSensorsInFlight: Promise<void> | null = null;
const EXTRA_SENSOR_TTL_MS = 3000;

function readWindowsExtraSensors(): Promise<{
  temperatureC: number | null;
  networkRxMbps: number | null;
  networkTxMbps: number | null;
}> {
  const psScript = `
$temp = $null
try {
  $zones = Get-CimInstance -ClassName Win32_PerfFormattedData_Counters_ThermalZoneInformation -ErrorAction SilentlyContinue
  $vals = @()
  foreach ($z in $zones) {
    if ($z.HighPrecisionTemperature -and $z.HighPrecisionTemperature -gt 2731) {
      $c = ($z.HighPrecisionTemperature / 10.0) - 273.15
      if ($c -ge 5 -and $c -le 115) { $vals += $c }
    } elseif ($z.Temperature -and $z.Temperature -gt 273) {
      $c = $z.Temperature - 273.15
      if ($c -ge 5 -and $c -le 115) { $vals += $c }
    }
  }
  if ($vals.Count -gt 0) { $temp = [math]::Round(($vals | Measure-Object -Maximum).Maximum, 1) }
} catch {}
$rx = 0
$tx = 0
try {
  $nics = Get-CimInstance -ClassName Win32_PerfFormattedData_Tcpip_NetworkInterface -ErrorAction SilentlyContinue
  foreach ($n in $nics) {
    if ($n.BytesReceivedPersec) { $rx += [double]$n.BytesReceivedPersec }
    if ($n.BytesSentPersec) { $tx += [double]$n.BytesSentPersec }
  }
} catch {}
@{ temp = $temp; rxBps = $rx; txBps = $tx } | ConvertTo-Json -Compress
`.trim();

  return new Promise((resolve) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', psScript],
      { timeout: 4000, windowsHide: true, maxBuffer: 32 * 1024 },
      (err, stdout) => {
        if (err || !stdout) {
          resolve({ temperatureC: null, networkRxMbps: null, networkTxMbps: null });
          return;
        }
        resolve(parseWindowsSensorJson(stdout));
      },
    );
  });
}

function readLinuxThermalC(): number | null {
  try {
    const base = '/sys/class/thermal';
    if (!fs.existsSync(base)) return null;
    const dirs = fs.readdirSync(base).filter((d) => d.startsWith('thermal_zone'));
    let maxC: number | null = null;
    for (const dir of dirs) {
      const raw = fs.readFileSync(`${base}/${dir}/temp`, 'utf8').trim();
      const val = Number(raw);
      if (!Number.isFinite(val)) continue;
      const c = val > 1000 ? val / 1000 : val;
      if (c >= 5 && c <= 115 && (maxC === null || c > maxC)) {
        maxC = Number(c.toFixed(1));
      }
    }
    return maxC;
  } catch {
    return null;
  }
}

async function refreshExtraSensorsIfStale(): Promise<void> {
  if (Date.now() - cachedExtraSensors.fetchedAt < EXTRA_SENSOR_TTL_MS) {
    return;
  }
  if (extraSensorsInFlight) {
    await extraSensorsInFlight;
    return;
  }
  extraSensorsInFlight = (async () => {
    try {
      if (process.platform === 'win32') {
        const res = await readWindowsExtraSensors();
        cachedExtraSensors = { ...res, fetchedAt: Date.now() };
      } else {
        cachedExtraSensors = {
          temperatureC: readLinuxThermalC(),
          networkRxMbps: null,
          networkTxMbps: null,
          fetchedAt: Date.now(),
        };
      }
    } finally {
      extraSensorsInFlight = null;
    }
  })();
  await extraSensorsInFlight;
}

export async function collectLocalHostTelemetry(): Promise<LocalHostTelemetry> {
  const current = readCpuTotals();
  let cpuUsage: number | null = null;

  const idleDelta = current.idle - prevCpuSnapshot.idle;
  const totalDelta = current.total - prevCpuSnapshot.total;
  if (totalDelta > 0) {
    const pct = ((totalDelta - idleDelta) / totalDelta) * 100;
    cpuUsage = Number(Math.max(0, Math.min(100, pct)).toFixed(1));
  }
  prevCpuSnapshot = current;

  const totalMem = os.totalmem();
  const freeMem = os.freemem();
  const memoryUsage =
    totalMem > 0
      ? Number(Math.max(0, Math.min(100, ((totalMem - freeMem) / totalMem) * 100)).toFixed(1))
      : null;

  await refreshExtraSensorsIfStale();

  return {
    cpuUsage,
    memoryUsage,
    temperatureC: cachedExtraSensors.temperatureC,
    networkRxMbps: cachedExtraSensors.networkRxMbps,
    networkTxMbps: cachedExtraSensors.networkTxMbps,
  };
}
