import os from 'os';
import type { NetworkAsset } from '../types/models';

export function detectLanServerUrl(port = 3000): string {
  const envUrl = process.env.APP_URL?.trim();
  if (envUrl && !/localhost|127\.0\.0\.1|MY_APP_URL/i.test(envUrl)) {
    return envUrl.replace(/\/$/, '');
  }
  const interfaces = os.networkInterfaces();
  const candidates: string[] = [];
  for (const entries of Object.values(interfaces)) {
    if (!entries) continue;
    for (const info of entries) {
      if (info.family === 'IPv4' && !info.internal) {
        candidates.push(info.address);
      }
    }
  }
  // Prioriza IPs típicos de LAN (192.168.x.x / 10.x.x.x) que não sejam adaptadores virtuais .56.1
  const preferred =
    candidates.find((ip) => /^192\.168\./.test(ip) && !ip.endsWith('.56.1')) ??
    candidates.find((ip) => /^10\./.test(ip)) ??
    candidates[0];
  return preferred ? `http://${preferred}:${port}` : `http://127.0.0.1:${port}`;
}

export function buildPythonLocalScript(
  assets: NetworkAsset[],
  defaultServerUrl = detectLanServerUrl(3000),
): string {
  const serializedAssets = JSON.stringify(
    assets.map((a) => ({
      name: a.name,
      asset_type: a.asset_type,
      ip_address: a.ip_address,
      location: a.location,
      alert_mode: a.alert_mode,
      alert_email: a.alert_email,
      check_interval_sec: a.check_interval_sec,
    })),
    null,
    4,
  );

  return `#!/usr/bin/env python3
"""
NetPulse Local — Agente de Telemetria em Python 3 (Windows / Linux / macOS)
Execução direta (envia CPU, Memória, Temperatura e Rede para o servidor NetPulse):
    python netpulse_local.py

Opcional (informando outro endereço de servidor):
    python netpulse_local.py --agent http://192.168.1.2:3000

No Windows funciona direto sem precisar instalar pacotes extras (usa CIM/PowerShell nativo).
Opcionalmente, instalar psutil acelera a coleta: pip install psutil
"""

import json
import os
import platform
import smtplib
import socket
import sqlite3
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone
from email.message import EmailMessage

try:
    import psutil
except ImportError:
    psutil = None

SERVER_URL = os.environ.get("NETPULSE_SERVER_URL", "${defaultServerUrl}")
ASSET_IP_OVERRIDE = os.environ.get("NETPULSE_ASSET_IP", "")
DB_FILE = os.environ.get("NETPULSE_DB", "netpulse_local.db")
SMTP_HOST = os.environ.get("SMTP_HOST", "")
SMTP_PORT = int(os.environ.get("SMTP_PORT", "587"))
SMTP_USER = os.environ.get("SMTP_USER", "")
SMTP_PASS = os.environ.get("SMTP_PASS", "")
SMTP_FROM = os.environ.get("SMTP_FROM", "netpulse@local.lan")

REGISTERED_ASSETS = json.loads(r'''${serializedAssets}''')


def init_db() -> sqlite3.Connection:
    conn = sqlite3.connect(DB_FILE, check_same_thread=False)
    conn.execute("""
        CREATE TABLE IF NOT EXISTS incident_logs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            asset_name TEXT NOT NULL,
            asset_type TEXT NOT NULL,
            ip_address TEXT NOT NULL,
            lost_at TEXT NOT NULL,
            recovered_at TEXT,
            alert_mode TEXT NOT NULL,
            details TEXT NOT NULL
        )
    """)
    conn.commit()
    return conn


def detect_local_ip(target_url: str) -> str:
    try:
        host = target_url.split("://", 1)[-1].split("/", 1)[0].split(":", 1)[0]
        sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        sock.connect((host, 3000))
        ip = sock.getsockname()[0]
        sock.close()
        return ip
    except Exception:
        return ""


def ping_host(ip_address: str) -> tuple[bool, float | None]:
    param = "-n" if platform.system().lower() == "windows" else "-c"
    cmd = ["ping", param, "1", ip_address]
    started = time.perf_counter()
    try:
        res = subprocess.run(
            cmd,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            timeout=3,
            check=False,
        )
        elapsed_ms = round((time.perf_counter() - started) * 1000.0, 1)
        return (res.returncode == 0, elapsed_ms if res.returncode == 0 else None)
    except Exception:
        return (False, None)


def send_alert_email(recipient: str, subject: str, body: str) -> None:
    if not (SMTP_HOST and SMTP_USER and SMTP_PASS and recipient):
        print(f"[ALERTA LOCAL] Para: {recipient} | Assunto: {subject}")
        return
    msg = EmailMessage()
    msg["From"] = SMTP_FROM
    msg["To"] = recipient
    msg["Subject"] = subject
    msg.set_content(body)
    with smtplib.SMTP(SMTP_HOST, SMTP_PORT, timeout=10) as server:
        server.starttls()
        server.login(SMTP_USER, SMTP_PASS)
        server.send_message(msg)


def collect_windows_native_telemetry() -> dict:
    ps_script = r"""
$cpu = $null
try {
  $procs = Get-CimInstance -ClassName Win32_Processor -ErrorAction SilentlyContinue
  $loads = @($procs | Where-Object { $null -ne $_.LoadPercentage } | ForEach-Object { [double]$_.LoadPercentage })
  if ($loads.Count -gt 0) { $cpu = [math]::Round(($loads | Measure-Object -Average).Average, 1) }
} catch {}
$mem = $null
try {
  $os = Get-CimInstance -ClassName Win32_OperatingSystem -ErrorAction SilentlyContinue
  if ($os -and $os.TotalVisibleMemorySize -gt 0) {
    $used = [double]$os.TotalVisibleMemorySize - [double]$os.FreePhysicalMemory
    $mem = [math]::Round(($used / [double]$os.TotalVisibleMemorySize) * 100.0, 1)
  }
} catch {}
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
@{
  cpu_usage = $cpu
  memory_usage = $mem
  temperature_c = $temp
  network_rx_mbps = [math]::Round(($rx * 8.0) / 1000000.0, 2)
  network_tx_mbps = [math]::Round(($tx * 8.0) / 1000000.0, 2)
} | ConvertTo-Json -Compress
""".strip()

    try:
        res = subprocess.run(
            ["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", ps_script],
            capture_output=True,
            text=True,
            timeout=6,
            check=False,
        )
        if res.returncode == 0 and res.stdout.strip():
            return json.loads(res.stdout.strip())
    except Exception:
        pass
    return {
        "cpu_usage": None,
        "memory_usage": None,
        "temperature_c": None,
        "network_rx_mbps": None,
        "network_tx_mbps": None,
    }


def collect_local_telemetry() -> dict:
    is_windows = platform.system().lower() == "windows"
    result = {
        "cpu_usage": None,
        "memory_usage": None,
        "temperature_c": None,
        "network_rx_mbps": None,
        "network_tx_mbps": None,
    }

    if psutil is not None:
        net1 = psutil.net_io_counters()
        t1 = time.perf_counter()
        cpu = psutil.cpu_percent(interval=1.0)
        net2 = psutil.net_io_counters()
        elapsed = max(0.1, time.perf_counter() - t1)
        result["cpu_usage"] = round(cpu, 1)
        result["memory_usage"] = round(psutil.virtual_memory().percent, 1)
        result["network_rx_mbps"] = max(
            0.0, round(((net2.bytes_recv - net1.bytes_recv) * 8.0) / (elapsed * 1_000_000.0), 2)
        )
        result["network_tx_mbps"] = max(
            0.0, round(((net2.bytes_sent - net1.bytes_sent) * 8.0) / (elapsed * 1_000_000.0), 2)
        )
        if hasattr(psutil, "sensors_temperatures"):
            temps = psutil.sensors_temperatures() or {}
            for entries in temps.values():
                if entries:
                    result["temperature_c"] = round(entries[0].current, 1)
                    break

    if is_windows and (
        result["cpu_usage"] is None
        or result["memory_usage"] is None
        or result["temperature_c"] is None
        or result["network_rx_mbps"] is None
    ):
        native = collect_windows_native_telemetry()
        for key in result:
            if result[key] is None and native.get(key) is not None:
                result[key] = native[key]

    return result


def push_agent_loop(server_url: str, asset_ip: str = "") -> None:
    endpoint = server_url.rstrip("/") + "/api/telemetry/ingest"
    local_ip = asset_ip.strip() or detect_local_ip(server_url)
    print(f"======================================================")
    print(f"NetPulse Agente de Telemetria iniciado!")
    print(f"Servidor destino : {endpoint}")
    print(f"IP desta máquina : {local_ip or '(detectado pelo servidor)'}")
    print(f"======================================================")

    while True:
        payload = collect_local_telemetry()
        if local_ip:
            payload["ip_address"] = local_ip
        data = json.dumps(payload).encode("utf-8")
        req = urllib.request.Request(
            endpoint,
            data=data,
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=5) as resp:
                print(
                    f"[OK {resp.status}] CPU={payload['cpu_usage']}% | "
                    f"RAM={payload['memory_usage']}% | "
                    f"Temp={payload['temperature_c']}°C | "
                    f"Rede={payload['network_rx_mbps']} Mbps"
                )
        except urllib.error.HTTPError as exc:
            err_body = exc.read().decode("utf-8", errors="ignore")
            print(f"[ERRO HTTP {exc.code}] {err_body}")
        except Exception as exc:
            print(f"[ERRO CONEXÃO] Não foi possível enviar para {endpoint}: {exc}")
        time.sleep(3)


def monitor_loop() -> None:
    conn = init_db()
    offline_state: dict[str, str] = {}
    print(f"NetPulse Local Python (modo monitor) iniciado com {len(REGISTERED_ASSETS)} ativo(s)...")

    while True:
        now_iso = datetime.now(timezone.utc).isoformat()
        for asset in REGISTERED_ASSETS:
            ip = asset["ip_address"]
            name = asset["name"]
            asset_type = asset["asset_type"]
            alert_mode = asset["alert_mode"]
            ok, latency = ping_host(ip)

            if not ok and ip not in offline_state:
                offline_state[ip] = now_iso
                details = f"Perda de ping detectada para {name} ({ip}) em {asset['location']}."
                conn.execute(
                    "INSERT INTO incident_logs (asset_name, asset_type, ip_address, lost_at, alert_mode, details) VALUES (?, ?, ?, ?, ?, ?)",
                    (name, asset_type, ip, now_iso, alert_mode, details),
                )
                conn.commit()
                if alert_mode in ("tela", "ambos"):
                    print(f"[ALERTA TELA] {now_iso} - {details}")
                if alert_mode in ("email", "ambos"):
                    send_alert_email(
                        asset.get("alert_email", ""),
                        f"[NetPulse] Perda de Ping: {name}",
                        details,
                    )
            elif ok and ip in offline_state:
                offline_state.pop(ip, None)
                conn.execute(
                    "UPDATE incident_logs SET recovered_at = ? WHERE ip_address = ? AND recovered_at IS NULL",
                    (now_iso, ip),
                )
                conn.commit()
                print(f"[RECUPERADO] {name} ({ip}) voltou a responder em {latency} ms")
            elif ok and asset_type in ("servidor", "switch"):
                telem = collect_local_telemetry()
                print(f"[OK] {name} ({ip}) | Ping: {latency} ms | Telemetria: {telem}")

        time.sleep(5)


if __name__ == "__main__":
    if "--monitor" in sys.argv:
        t = threading.Thread(target=monitor_loop, daemon=False)
        t.start()
    else:
        url = SERVER_URL
        if "--agent" in sys.argv:
            idx = sys.argv.index("--agent")
            if idx + 1 < len(sys.argv):
                url = sys.argv[idx + 1]
        push_agent_loop(url, ASSET_IP_OVERRIDE)
`;
}
