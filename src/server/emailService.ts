import nodemailer from 'nodemailer';
import type {
  EmailOutboxItem,
  SmtpSettingsPublic,
  SmtpSettingsUpdatePayload,
} from '../types/models';
import { isValidEmail, isValidIpOrHost } from '../utils/validation';
import {
  db,
  getStoredSmtpSettings,
  saveStoredSmtpSettings,
} from './db';

export interface ResolvedSmtpConfig {
  enabled: boolean;
  host: string;
  port: number;
  secure: boolean;
  user: string;
  pass: string;
  from_email: string;
  reject_unauthorized: boolean;
  source: 'database' | 'env' | 'none';
  updated_at: string | null;
}

export function isResolvedConfigReady(cfg: ResolvedSmtpConfig): boolean {
  if (!cfg.enabled) return false;
  if (!cfg.host.trim()) return false;
  if (!Number.isInteger(cfg.port) || cfg.port < 1 || cfg.port > 65535) return false;
  if (cfg.user.trim() && !cfg.pass) return false;
  return true;
}

export function resolveActiveSmtpConfig(): ResolvedSmtpConfig {
  const stored = getStoredSmtpSettings();
  if (stored) {
    return {
      enabled: Boolean(stored.enabled),
      host: stored.host.trim(),
      port: Number(stored.port) || 587,
      secure: Boolean(stored.secure),
      user: stored.user.trim(),
      pass: stored.pass,
      from_email: stored.from_email.trim() || stored.user.trim() || 'netpulse@local.lan',
      reject_unauthorized: Boolean(stored.reject_unauthorized),
      source: 'database',
      updated_at: stored.updated_at,
    };
  }

  const envHost = process.env.SMTP_HOST?.trim() ?? '';
  const envPort = Number(process.env.SMTP_PORT || 587);
  const envUser = process.env.SMTP_USER?.trim() ?? '';
  const envPass = process.env.SMTP_PASS?.trim() ?? '';
  const envFrom = process.env.SMTP_FROM?.trim() || envUser || 'netpulse@local.lan';

  if (envHost) {
    return {
      enabled: true,
      host: envHost,
      port: Number.isInteger(envPort) && envPort >= 1 && envPort <= 65535 ? envPort : 587,
      secure: envPort === 465,
      user: envUser,
      pass: envPass,
      from_email: envFrom,
      reject_unauthorized: true,
      source: 'env',
      updated_at: null,
    };
  }

  return {
    enabled: false,
    host: '',
    port: 587,
    secure: false,
    user: '',
    pass: '',
    from_email: envFrom,
    reject_unauthorized: true,
    source: 'none',
    updated_at: null,
  };
}

export function isSmtpConfigured(): boolean {
  return isResolvedConfigReady(resolveActiveSmtpConfig());
}

export function getPublicSmtpSettings(): SmtpSettingsPublic {
  const cfg = resolveActiveSmtpConfig();
  return {
    enabled: cfg.enabled,
    host: cfg.host,
    port: cfg.port,
    secure: cfg.secure,
    user: cfg.user,
    has_pass: Boolean(cfg.pass),
    from_email: cfg.from_email,
    reject_unauthorized: cfg.reject_unauthorized,
    source: cfg.source,
    configured: isResolvedConfigReady(cfg),
    updated_at: cfg.updated_at,
  };
}

export function validateSmtpPayload(
  payload: SmtpSettingsUpdatePayload,
  hasExistingPass: boolean,
): string | null {
  const host = (payload.host ?? '').trim();
  const port = Number(payload.port);
  const user = (payload.user ?? '').trim();
  const fromEmail = (payload.from_email ?? '').trim();

  if (payload.enabled) {
    if (!host || !isValidIpOrHost(host)) {
      return 'Informe um servidor SMTP válido (ex.: smtp.gmail.com ou 192.168.1.25).';
    }
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      return 'Informe uma porta SMTP válida entre 1 e 65535 (ex.: 587 ou 465).';
    }
    const willHavePass = payload.clear_pass
      ? false
      : Boolean(payload.pass && payload.pass.length > 0) || hasExistingPass;
    if (user && !willHavePass) {
      return 'Informe a senha (ou Senha de App) para autenticar o usuário SMTP.';
    }
  } else if (host && !isValidIpOrHost(host)) {
    return 'Endereço do servidor SMTP inválido.';
  }

  if (fromEmail && !isValidEmail(fromEmail)) {
    return 'Informe um endereço de e-mail remetente válido (ex.: alertas@suaempresa.com.br).';
  }

  return null;
}

export function updateSmtpSettings(payload: SmtpSettingsUpdatePayload): SmtpSettingsPublic {
  const current = resolveActiveSmtpConfig();
  const nextPass = payload.clear_pass
    ? ''
    : payload.pass && payload.pass.length > 0
      ? payload.pass
      : current.pass;

  const port = Number.isInteger(Number(payload.port)) ? Number(payload.port) : 587;
  const host = (payload.host ?? '').trim();
  const user = (payload.user ?? '').trim();
  const fromEmail = (payload.from_email ?? '').trim() || user || 'netpulse@local.lan';

  saveStoredSmtpSettings({
    enabled: Boolean(payload.enabled),
    host,
    port,
    secure: Boolean(payload.secure),
    user,
    pass: nextPass,
    from_email: fromEmail,
    reject_unauthorized: Boolean(payload.reject_unauthorized),
  });

  return getPublicSmtpSettings();
}

export function formatSmtpError(err: unknown): string {
  const raw =
    err instanceof Error
      ? err.message
      : typeof err === 'string'
        ? err
        : 'Erro desconhecido ao enviar e-mail via SMTP.';
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code ?? '')
      : '';
  const responseCode =
    typeof err === 'object' && err !== null && 'responseCode' in err
      ? Number((err as { responseCode?: unknown }).responseCode ?? 0)
      : 0;

  if (
    code === 'EAUTH' ||
    responseCode === 535 ||
    responseCode === 534 ||
    /535|534|invalid login|username and password not accepted|badcredentials|authentication failed/i.test(
      raw,
    )
  ) {
    if (/gmail|google|534|application-specific|app password|badcredentials/i.test(raw)) {
      return `Falha de autenticação no Gmail/Google: use uma "Senha de App" de 16 caracteres (com verificação em 2 etapas ativa) em vez da senha normal da conta. (${raw})`;
    }
    return `Falha de autenticação SMTP: usuário ou senha rejeitados pelo servidor. (${raw})`;
  }

  if (/wrong version number|ssl routines|tls/i.test(raw) && !/self[- ]signed|unable to verify/i.test(raw)) {
    return `Erro de criptografia SSL/TLS: para porta 465 marque SSL/TLS; para porta 587 deixe SSL/TLS desmarcado (STARTTLS automático). (${raw})`;
  }

  if (/self[- ]signed|unable to verify|DEPTH_ZERO_SELF_SIGNED_CERT|CERT_/i.test(raw)) {
    return `Certificado TLS não confiável ou autoassinado. Para servidor SMTP interno, desative a verificação estrita de certificado. (${raw})`;
  }

  if (code === 'ENOTFOUND' || /ENOTFOUND/i.test(raw)) {
    return `Servidor SMTP não encontrado (DNS). Verifique o endereço do host. (${raw})`;
  }

  if (code === 'ECONNREFUSED' || /ECONNREFUSED/i.test(raw)) {
    return `Conexão recusada pelo servidor SMTP. Verifique o host, a porta e o firewall. (${raw})`;
  }

  if (code === 'ETIMEDOUT' || code === 'ESOCKET' || /timed out|ETIMEDOUT/i.test(raw)) {
    return `Tempo limite excedido ao conectar ao servidor SMTP. Verifique a porta (587/465) e liberação de rede/firewall. (${raw})`;
  }

  return raw;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function buildHtmlEmail(subject: string, textBody: string): string {
  const safeSubject = escapeHtml(subject);
  const safeBodyHtml = escapeHtml(textBody).replace(/\n/g, '<br />');
  return `<!DOCTYPE html>
<html lang="pt-BR">
  <body style="margin:0;padding:24px;background-color:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#0f172a;">
    <div style="max-width:600px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;">
      <div style="background:#0f172a;color:#ffffff;padding:16px 24px;">
        <div style="font-size:12px;letter-spacing:0.06em;text-transform:uppercase;color:#38bdf8;font-weight:600;">NetPulse Local</div>
        <div style="margin-top:4px;font-size:16px;font-weight:600;">${safeSubject}</div>
      </div>
      <div style="padding:20px 24px;font-size:14px;line-height:1.6;color:#334155;">
        ${safeBodyHtml}
      </div>
      <div style="padding:12px 24px;background:#f1f5f9;border-top:1px solid #e2e8f0;font-size:12px;color:#64748b;">
        Enviado automaticamente pelo sistema de monitoramento NetPulse Local.
      </div>
    </div>
  </body>
</html>`;
}

function mergeConfigWithOverride(
  override?: Partial<SmtpSettingsUpdatePayload>,
): ResolvedSmtpConfig {
  const current = resolveActiveSmtpConfig();
  if (!override) return current;

  const port =
    override.port !== undefined && Number.isInteger(Number(override.port))
      ? Number(override.port)
      : current.port;
  const pass = override.clear_pass
    ? ''
    : override.pass && override.pass.length > 0
      ? override.pass
      : current.pass;

  return {
    enabled: override.enabled !== undefined ? Boolean(override.enabled) : true,
    host: override.host !== undefined ? override.host.trim() : current.host,
    port,
    secure: override.secure !== undefined ? Boolean(override.secure) : current.secure,
    user: override.user !== undefined ? override.user.trim() : current.user,
    pass,
    from_email:
      override.from_email !== undefined && override.from_email.trim()
        ? override.from_email.trim()
        : current.from_email,
    reject_unauthorized:
      override.reject_unauthorized !== undefined
        ? Boolean(override.reject_unauthorized)
        : current.reject_unauthorized,
    source: current.source,
    updated_at: current.updated_at,
  };
}

function createTransporter(cfg: ResolvedSmtpConfig) {
  return nodemailer.createTransport({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.secure,
    auth: cfg.user ? { user: cfg.user, pass: cfg.pass } : undefined,
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 15_000,
    tls: {
      rejectUnauthorized: cfg.reject_unauthorized,
    },
  });
}

export async function verifySmtpConnection(
  override?: Partial<SmtpSettingsUpdatePayload>,
): Promise<{ ok: boolean; error?: string }> {
  const cfg = mergeConfigWithOverride(override);
  if (!cfg.host) {
    return { ok: false, error: 'Informe o servidor SMTP antes de testar a conexão.' };
  }
  if (cfg.user && !cfg.pass) {
    return { ok: false, error: 'Informe a senha SMTP (ou Senha de App) para autenticar.' };
  }

  try {
    const transporter = createTransporter(cfg);
    await transporter.verify();
    return { ok: true };
  } catch (err) {
    return { ok: false, error: formatSmtpError(err) };
  }
}

async function sendViaTransporter(
  cfg: ResolvedSmtpConfig,
  params: { recipient: string; subject: string; body: string },
): Promise<{ sent: boolean; error: string }> {
  if (!isResolvedConfigReady(cfg)) {
    return { sent: false, error: '' };
  }
  try {
    const transporter = createTransporter(cfg);
    await transporter.sendMail({
      from: cfg.from_email || cfg.user || 'netpulse@local.lan',
      to: params.recipient,
      subject: params.subject,
      text: params.body,
      html: buildHtmlEmail(params.subject, params.body),
    });
    return { sent: true, error: '' };
  } catch (err) {
    return { sent: false, error: formatSmtpError(err) };
  }
}

export async function dispatchEmailNotification(params: {
  recipient: string;
  subject: string;
  body: string;
  category: 'alerta_ativo' | 'recuperacao_senha';
}): Promise<'enviado_smtp' | 'caixa_local'> {
  const cfg = resolveActiveSmtpConfig();
  const result = await sendViaTransporter(cfg, params);
  const deliveryStatus: 'enviado_smtp' | 'caixa_local' = result.sent
    ? 'enviado_smtp'
    : 'caixa_local';

  db.prepare(
    `INSERT INTO email_outbox (recipient, subject, body, category, delivery_status, error_message, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    params.recipient,
    params.subject,
    params.body,
    params.category,
    deliveryStatus,
    result.error,
    new Date().toISOString(),
  );

  return deliveryStatus;
}

export async function sendTestEmail(
  recipient: string,
  override?: Partial<SmtpSettingsUpdatePayload>,
): Promise<{
  ok: boolean;
  delivery_status: 'enviado_smtp' | 'caixa_local';
  error?: string;
  outbox_id: number;
}> {
  const cfg = mergeConfigWithOverride(override);
  const nowStr = new Date().toLocaleString('pt-BR');
  const subject = '[NetPulse TESTE] Confirmação de Envio SMTP';
  const body = `Olá!\n\nEste é um e-mail de teste enviado pelo NetPulse Local para confirmar que o servidor SMTP está configurado e funcionando corretamente.\n\nServidor SMTP: ${cfg.host || '(não configurado)'}:${cfg.port}\nData/Hora: ${nowStr}\n\nSe você recebeu esta mensagem, os alertas automáticos de perda de ping e recuperação de ativos serão entregues normalmente.`;

  if (!isResolvedConfigReady({ ...cfg, enabled: true })) {
    return {
      ok: false,
      delivery_status: 'caixa_local',
      error: 'Preencha os dados obrigatórios do servidor SMTP (host, porta e credenciais) antes de enviar o teste.',
      outbox_id: 0,
    };
  }

  const result = await sendViaTransporter({ ...cfg, enabled: true }, {
    recipient,
    subject,
    body,
  });

  const deliveryStatus: 'enviado_smtp' | 'caixa_local' = result.sent
    ? 'enviado_smtp'
    : 'caixa_local';

  const info = db
    .prepare(
      `INSERT INTO email_outbox (recipient, subject, body, category, delivery_status, error_message, created_at)
       VALUES (?, ?, ?, 'alerta_ativo', ?, ?, ?)`,
    )
    .run(recipient, subject, body, deliveryStatus, result.error, new Date().toISOString());

  return {
    ok: result.sent,
    delivery_status: deliveryStatus,
    error: result.error || undefined,
    outbox_id: Number(info.lastInsertRowid),
  };
}

export async function retryOutboxEmail(
  outboxId: number,
): Promise<{ ok: boolean; item: EmailOutboxItem | null; error?: string }> {
  const existing = db
    .prepare('SELECT * FROM email_outbox WHERE id = ?')
    .get(outboxId) as EmailOutboxItem | undefined;
  if (!existing) {
    return { ok: false, item: null, error: 'Registro de e-mail não encontrado.' };
  }

  const cfg = resolveActiveSmtpConfig();
  if (!isResolvedConfigReady(cfg)) {
    return {
      ok: false,
      item: existing,
      error: 'Configure e ative o servidor SMTP antes de reenviar e-mails.',
    };
  }

  const result = await sendViaTransporter(cfg, {
    recipient: existing.recipient,
    subject: existing.subject,
    body: existing.body,
  });

  const nextStatus: 'enviado_smtp' | 'caixa_local' = result.sent
    ? 'enviado_smtp'
    : 'caixa_local';

  db.prepare(
    `UPDATE email_outbox
     SET delivery_status = ?, error_message = ?
     WHERE id = ?`,
  ).run(nextStatus, result.error, outboxId);

  const updated = db
    .prepare('SELECT * FROM email_outbox WHERE id = ?')
    .get(outboxId) as EmailOutboxItem;

  return {
    ok: result.sent,
    item: updated,
    error: result.error || undefined,
  };
}
