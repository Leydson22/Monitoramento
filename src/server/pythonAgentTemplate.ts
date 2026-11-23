import type { NetworkAsset } from '../types/models';

export function buildPythonLocalScript(assets: NetworkAsset[]): string {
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
NetPulse Local — Agente Local de Monitoramento em Python 3
Dependências recomendadas: pip install flask psutil
Execução local: python netpulse_local.py
"""

import json
import os
import platform
import smtplib
import sqlite3
import subprocess
import threading
import time
from datetime import datetime, timezone
from email.message import EmailMessage

try:
    import psutil
except ImportError:
    psutil = None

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


def collect_local_telemetry() -> dict:
    if psutil is None:
        return {"cpu": None, "memory": None, "temp": None, "net_mbps": None}
    cpu = psutil.cpu_percent(interval=0.2)
    mem = psutil.virtual_memory().percent
    temp = None
    if hasattr(psutil, "sensors_temperatures"):
        temps = psutil.sensors_temperatures() or {}
        for entries in temps.values():
            if entries:
                temp = entries[0].current
                break
    return {"cpu": cpu, "memory": mem, "temp": temp}


def monitor_loop() -> None:
    conn = init_db()
    offline_state: dict[str, str] = {}
    print(f"NetPulse Local Python iniciado com {len(REGISTERED_ASSETS)} ativo(s)...")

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
                print(f"[OK] {name} ({ip}) | Ping: {latency} ms | Telemetria local: {telem}")

        time.sleep(5)


if __name__ == "__main__":
    t = threading.Thread(target=monitor_loop, daemon=False)
    t.start()
`;
}
