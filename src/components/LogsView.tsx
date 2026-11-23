import React, { useEffect, useMemo, useState } from 'react';
import {
  Code2,
  Database,
  Download,
  Mail,
  RefreshCw,
  Search,
} from 'lucide-react';
import type {
  AssetType,
  EmailOutboxItem,
  IncidentLog,
  UserRole,
} from '../types/models';
import { api } from '../services/api';
import {
  alertModeLabel,
  assetTypeLabel,
  canViewEmailOutbox,
  escapeCsvCell,
  formatDuration,
} from '../utils/validation';

interface LogsViewProps {
  userRole: UserRole;
}

const EVENT_LABELS: Record<IncidentLog['event_type'], string> = {
  ping_loss: 'Perda de Ping',
  recovery: 'Recuperação',
  threshold_alert: 'Alerta Telemetria',
  manual_test: 'Teste Manual',
};

export function LogsView({ userRole }: LogsViewProps) {
  const [tab, setTab] = useState<'incidents' | 'emails'>('incidents');
  const [logs, setLogs] = useState<IncidentLog[]>([]);
  const [emails, setEmails] = useState<EmailOutboxItem[]>([]);
  const [smtpConfigured, setSmtpConfigured] = useState(false);
  const [loading, setLoading] = useState(true);
  const [assetTypeFilter, setAssetTypeFilter] = useState<'todos' | AssetType>('todos');
  const [eventFilter, setEventFilter] = useState<string>('todos');
  const [search, setSearch] = useState('');
  const [exportMessage, setExportMessage] = useState<string | null>(null);

  const allowEmails = canViewEmailOutbox(userRole);

  async function loadData() {
    setLoading(true);
    try {
      const logRes = await api.listLogs({
        assetType: assetTypeFilter,
        eventType: eventFilter,
      });
      setLogs(logRes.logs);

      if (allowEmails) {
        const emailRes = await api.listEmails();
        setEmails(emailRes.emails);
        setSmtpConfigured(emailRes.smtpConfigured);
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadData();
  }, [assetTypeFilter, eventFilter, allowEmails]);

  const filteredLogs = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return logs;
    return logs.filter(
      (l) =>
        l.asset_name.toLowerCase().includes(q) ||
        l.ip_address.toLowerCase().includes(q) ||
        l.details.toLowerCase().includes(q),
    );
  }, [logs, search]);

  function handleExportCsv() {
    const headers = [
      'ID',
      'Ativo',
      'Tipo',
      'IP',
      'Evento',
      'Data_Perda',
      'Data_Recuperacao',
      'Duracao_Segundos',
      'Canal_Alerta',
      'Email_Enviado',
      'Log_Detalhes',
    ];
    const rows = filteredLogs.map((l) => [
      l.id,
      l.asset_name,
      assetTypeLabel(l.asset_type),
      l.ip_address,
      EVENT_LABELS[l.event_type],
      l.lost_at,
      l.recovered_at ?? '',
      l.duration_sec ?? '',
      alertModeLabel(l.alert_channel),
      l.email_sent ? 'Sim' : 'Não',
      l.details,
    ]);
    const csv = [headers, ...rows]
      .map((cols) => cols.map((c) => escapeCsvCell(c)).join(';'))
      .join('\n');
    const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `netpulse_logs_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    setExportMessage('Arquivo CSV de inatividade exportado com sucesso.');
  }

  async function handleDownloadPythonAgent() {
    try {
      const code = await api.downloadPythonAgent();
      const blob = new Blob([code], { type: 'text/x-python;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'netpulse_local.py';
      a.click();
      URL.revokeObjectURL(url);
      setExportMessage('Script Python local (netpulse_local.py) gerado com seus ativos cadastrados.');
    } catch {
      setExportMessage('Não foi possível baixar o script Python local.');
    }
  }

  return (
    <div className="space-y-5">
      {/* Top Tabs & Export Actions */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg self-start">
          <button
            type="button"
            onClick={() => setTab('incidents')}
            className={`min-h-[36px] px-3.5 py-1.5 text-xs font-medium rounded-md inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
              tab === 'incidents'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Database className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Inatividade e Perda de Ping</span>
          </button>

          {allowEmails && (
            <button
              type="button"
              onClick={() => setTab('emails')}
              className={`min-h-[36px] px-3.5 py-1.5 text-xs font-medium rounded-md inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
                tab === 'emails'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Mail className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Alertas e E-mails ({emails.length})</span>
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => loadData()}
            className="min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Atualizar</span>
          </button>
          <button
            type="button"
            onClick={handleExportCsv}
            className="min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Exportar CSV</span>
          </button>
          <button
            type="button"
            onClick={handleDownloadPythonAgent}
            className="min-h-[38px] px-3.5 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <Code2 className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Baixar Script Python Local</span>
          </button>
        </div>
      </div>

      {exportMessage && (
        <p role="status" className="text-xs font-medium text-emerald-700 px-1">
          {exportMessage}
        </p>
      )}

      {tab === 'incidents' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          {/* Embedded Incident Filters Header */}
          <div className="p-4 border-b border-slate-200 bg-slate-50/40 flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
            <div className="flex flex-wrap items-center gap-2.5">
              <div>
                <label htmlFor="log-asset-type" className="sr-only">
                  Filtrar por tipo de ativo
                </label>
                <select
                  id="log-asset-type"
                  value={assetTypeFilter}
                  onChange={(e) => setAssetTypeFilter(e.target.value as 'todos' | AssetType)}
                  className="min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700"
                >
                  <option value="todos">Todos os tipos de ativo</option>
                  <option value="periferico">Somente Periféricos (Perda de Ping)</option>
                  <option value="servidor">Somente Servidores</option>
                  <option value="switch">Somente Switches</option>
                </select>
              </div>

              <div>
                <label htmlFor="log-event-type" className="sr-only">
                  Filtrar por tipo de evento
                </label>
                <select
                  id="log-event-type"
                  value={eventFilter}
                  onChange={(e) => setEventFilter(e.target.value)}
                  className="min-h-[38px] rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700"
                >
                  <option value="todos">Todos os eventos</option>
                  <option value="ping_loss">Perda de Ping</option>
                  <option value="recovery">Recuperação</option>
                  <option value="threshold_alert">Alerta de Telemetria</option>
                  <option value="manual_test">Teste Manual</option>
                </select>
              </div>
            </div>

            <div className="relative md:w-72">
              <Search
                className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <label htmlFor="log-search" className="sr-only">
                Pesquisar registros de log
              </label>
              <input
                id="log-search"
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Pesquisar ativo, IP ou detalhe..."
                className="w-full min-h-[38px] pl-9 pr-3 py-1.5 rounded-lg border border-slate-300 bg-white text-sm focus:border-sky-600 focus:outline-none focus:ring-2 focus:ring-sky-600/20"
              />
            </div>
          </div>

          {/* Logs Database Table */}
          <div>
            {loading ? (
              <div className="p-8 space-y-3" aria-busy="true">
                <div className="h-10 bg-slate-100 rounded animate-pulse" />
                <div className="h-10 bg-slate-100 rounded animate-pulse" />
              </div>
            ) : filteredLogs.length === 0 ? (
              <div className="p-10 text-center text-sm text-slate-500">
                Nenhum registro de inatividade ou perda de ping encontrado para o filtro selecionado.
              </div>
            ) : (
              <>
                <div className="hidden lg:block overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-600">
                        <th className="py-3 px-4">Data / Hora da Perda</th>
                        <th className="py-3 px-4">Ativo &amp; IP</th>
                        <th className="py-3 px-4">Evento</th>
                        <th className="py-3 px-4">Duração</th>
                        <th className="py-3 px-4">Alerta</th>
                        <th className="py-3 px-4">Log de Informações (Banco Local)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-sm">
                      {filteredLogs.map((log) => (
                        <tr key={log.id} className="hover:bg-slate-50/70 align-top">
                          <td className="py-3 px-4 font-mono text-xs text-slate-700 whitespace-nowrap tabular-nums">
                            {new Date(log.lost_at).toLocaleString('pt-BR')}
                          </td>
                          <td className="py-3 px-4 whitespace-nowrap">
                            <p className="font-semibold text-slate-900">{log.asset_name}</p>
                            <p className="text-xs text-slate-500">
                              {assetTypeLabel(log.asset_type)} ·{' '}
                              <span className="font-mono">{log.ip_address}</span>
                            </p>
                          </td>
                          <td className="py-3 px-4 whitespace-nowrap">
                            <span
                              className={`text-xs font-semibold ${
                                log.severity === 'critico'
                                  ? 'text-red-600'
                                  : log.severity === 'alerta'
                                    ? 'text-amber-700'
                                    : 'text-emerald-700'
                              }`}
                            >
                              {EVENT_LABELS[log.event_type]}
                            </span>
                          </td>
                          <td className="py-3 px-4 font-mono text-xs text-slate-700 whitespace-nowrap tabular-nums">
                            {formatDuration(log.duration_sec)}
                          </td>
                          <td className="py-3 px-4 text-xs text-slate-600 whitespace-nowrap">
                            {alertModeLabel(log.alert_channel)}
                            {log.email_sent ? ' · E-mail disparado' : ''}
                          </td>
                          <td className="py-3 px-4 text-xs text-slate-700 leading-relaxed max-w-md">
                            {log.details}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Mobile & Tablet Stacked Log Cards */}
                <div className="lg:hidden divide-y divide-slate-200">
                  {filteredLogs.map((log) => (
                    <div key={log.id} className="p-4 space-y-1.5">
                      <div className="flex items-start justify-between gap-2">
                        <p className="font-semibold text-sm text-slate-900">{log.asset_name}</p>
                        <span
                          className={`text-xs font-semibold shrink-0 ${
                            log.severity === 'critico'
                              ? 'text-red-600'
                              : log.severity === 'alerta'
                                ? 'text-amber-700'
                                : 'text-emerald-700'
                          }`}
                        >
                          {EVENT_LABELS[log.event_type]}
                        </span>
                      </div>
                      <p className="text-xs text-slate-500 font-mono tabular-nums">
                        {new Date(log.lost_at).toLocaleString('pt-BR')} · {log.ip_address} ·{' '}
                        {formatDuration(log.duration_sec)}
                      </p>
                      <p className="text-xs text-slate-700 leading-relaxed">{log.details}</p>
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {tab === 'emails' && allowEmails && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-semibold text-slate-700">
              Registro de E-mails de Alerta e Recuperação de Senha
            </p>
            <p className="text-xs text-slate-500">
              Modo de envio:{' '}
              <strong className="text-slate-800">
                {smtpConfigured ? 'SMTP Externo Configurado' : 'Caixa de Saída Local (SQLite)'}
              </strong>
            </p>
          </div>

          {emails.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500">
              Nenhum e-mail de alerta ou recuperação foi registrado até o momento.
            </div>
          ) : (
            <ul className="divide-y divide-slate-200">
              {emails.map((item) => (
                <li key={item.id} className="p-4 sm:p-5 space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-sm font-semibold text-slate-900">{item.subject}</p>
                    <span className="font-mono text-xs text-slate-500 tabular-nums">
                      {new Date(item.created_at).toLocaleString('pt-BR')}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500">
                    Para: <span className="font-mono text-slate-700">{item.recipient}</span> ·{' '}
                    {item.category === 'recuperacao_senha' ? 'Recuperação de Senha' : 'Alerta de Ativo'} ·{' '}
                    {item.delivery_status === 'enviado_smtp' ? 'Enviado via SMTP' : 'Salvo na Caixa Local'}
                  </p>
                  <pre className="mt-2 whitespace-pre-wrap font-sans text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-lg p-3 leading-relaxed">
                    {item.body}
                  </pre>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
