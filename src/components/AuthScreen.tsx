import React, { useState } from 'react';
import {
  Activity,
  ArrowLeft,
  CheckCircle2,
  KeyRound,
  Lock,
  Mail,
  Moon,
  Network,
  ShieldCheck,
  Sun,
  UserCheck,
} from 'lucide-react';
import type { AuthSessionResponse } from '../types/models';
import type { ThemeMode } from '../hooks/useTheme';
import { api } from '../services/api';

interface AuthScreenProps {
  needsAdminSetup: boolean;
  smtpConfigured: boolean;
  theme: ThemeMode;
  onToggleTheme: () => void;
  onAuthenticated: (session: AuthSessionResponse) => void;
}

type AuthMode = 'setup' | 'login' | 'recover_request' | 'recover_confirm';

export function AuthScreen({
  needsAdminSetup,
  smtpConfigured,
  theme,
  onToggleTheme,
  onAuthenticated,
}: AuthScreenProps) {
  const isDark = theme === 'dark';
  const [mode, setMode] = useState<AuthMode>(needsAdminSetup ? 'setup' : 'login');

  // Setup Admin state
  const [setupName, setSetupName] = useState('Administrador Local');
  const [setupEmail, setSetupEmail] = useState('admin@empresa.local');
  const [setupDepartment, setSetupDepartment] = useState('Infraestrutura TI');
  const [setupPassword, setSetupPassword] = useState('');
  const [setupConfirm, setSetupConfirm] = useState('');

  // Login state
  const [loginId, setLoginId] = useState('');
  const [password, setPassword] = useState('');

  // Recovery state
  const [recoverIdentifier, setRecoverIdentifier] = useState('');
  const [recoverCode, setRecoverCode] = useState('');
  const [recoverNewPassword, setRecoverNewPassword] = useState('');
  const [recoverConfirmPassword, setRecoverConfirmPassword] = useState('');

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);

  const resetMessages = () => {
    setError(null);
    setInfoMessage(null);
  };

  async function handleAdminSetup(e: React.FormEvent) {
    e.preventDefault();
    resetMessages();
    if (setupPassword.length < 6) {
      setError('A senha do administrador deve ter no mínimo 6 caracteres.');
      return;
    }
    if (setupPassword !== setupConfirm) {
      setError('As senhas digitadas não coincidem.');
      return;
    }
    setLoading(true);
    try {
      const session = await api.bootstrapAdmin({
        full_name: setupName,
        email: setupEmail,
        department: setupDepartment,
        password: setupPassword,
      });
      onAuthenticated(session);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erro ao configurar administrador.');
    } finally {
      setLoading(false);
    }
  }

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    resetMessages();
    if (!loginId.trim() || !password) {
      setError('Preencha o ID de login e a senha.');
      return;
    }
    setLoading(true);
    try {
      const session = await api.login({ login_id: loginId.trim(), password });
      onAuthenticated(session);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Falha na autenticação.');
    } finally {
      setLoading(false);
    }
  }

  async function handleRequestRecovery(e: React.FormEvent) {
    e.preventDefault();
    resetMessages();
    if (!recoverIdentifier.trim()) {
      setError('Informe seu ID de login ou e-mail cadastrado.');
      return;
    }
    setLoading(true);
    try {
      const res = await api.forgotPassword(recoverIdentifier.trim());
      setInfoMessage(res.message);
      setMode('recover_confirm');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erro ao solicitar código de recuperação.');
    } finally {
      setLoading(false);
    }
  }

  async function handleConfirmRecovery(e: React.FormEvent) {
    e.preventDefault();
    resetMessages();
    if (!/^\d{6}$/.test(recoverCode.trim())) {
      setError('Informe o código numérico de 6 dígitos recebido por e-mail.');
      return;
    }
    if (recoverNewPassword.length < 6) {
      setError('A nova senha deve ter no mínimo 6 caracteres.');
      return;
    }
    if (recoverNewPassword !== recoverConfirmPassword) {
      setError('A confirmação da nova senha não coincide.');
      return;
    }
    setLoading(true);
    try {
      const res = await api.resetPassword({
        identifier: recoverIdentifier.trim(),
        code: recoverCode.trim(),
        newPassword: recoverNewPassword,
      });
      setInfoMessage(res.message);
      setRecoverCode('');
      setRecoverNewPassword('');
      setRecoverConfirmPassword('');
      setLoginId(recoverIdentifier.trim());
      setMode('login');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Não foi possível redefinir a senha.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-slate-50 grid grid-cols-1 lg:grid-cols-12">
      {/* Left Architectural Brand & Capabilities Column */}
      <aside className="lg:col-span-5 bg-slate-900 dark:bg-slate-950 dark:border-r dark:border-slate-800 text-slate-100 p-8 sm:p-12 lg:p-14 flex flex-col justify-between">
        <div>
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-sky-600 flex items-center justify-center shrink-0">
                <Network className="w-5 h-5 text-white" aria-hidden="true" />
              </div>
              <span className="font-display text-xl font-bold tracking-tight text-white">
                NetPulse Local
              </span>
            </div>
            <button
              type="button"
              onClick={onToggleTheme}
              aria-pressed={isDark}
              aria-label={isDark ? 'Alternar para tema claro' : 'Alternar para tema escuro'}
              title={isDark ? 'Alternar para tema claro' : 'Alternar para tema escuro'}
              className="min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-700 bg-slate-800/80 text-xs font-medium text-slate-200 hover:bg-slate-800 inline-flex items-center gap-2 cursor-pointer"
            >
              {isDark ? (
                <Moon className="w-3.5 h-3.5 text-sky-400" aria-hidden="true" />
              ) : (
                <Sun className="w-3.5 h-3.5 text-amber-400" aria-hidden="true" />
              )}
              <span>{isDark ? 'Escuro' : 'Claro'}</span>
            </button>
          </div>

          <h1 className="mt-10 font-display text-3xl sm:text-4xl font-semibold tracking-tight text-white leading-tight">
            Monitoramento local de ativos de rede com controle de acesso
          </h1>
          <p className="mt-4 text-slate-300 text-base leading-relaxed max-w-md">
            Centralize servidores, switches e periféricos em um painel responsivo com telemetria em tempo real, registro de perdas de ping em banco local e alertas configuráveis.
          </p>

          <dl className="mt-10 space-y-6 border-t border-slate-800 pt-8">
            <div className="flex gap-4">
              <ShieldCheck className="w-5 h-5 text-sky-400 shrink-0 mt-0.5" aria-hidden="true" />
              <div>
                <dt className="text-sm font-semibold text-white">
                  Três níveis de acesso gerenciados localmente
                </dt>
                <dd className="mt-1 text-sm text-slate-400">
                  Administração (usuários, ativos e logs), Operação (cadastro e gestão de ativos) e Monitoramento (visualização em tempo real).
                </dd>
              </div>
            </div>

            <div className="flex gap-4">
              <Activity className="w-5 h-5 text-sky-400 shrink-0 mt-0.5" aria-hidden="true" />
              <div>
                <dt className="text-sm font-semibold text-white">
                  Telemetria completa e banco de inatividade
                </dt>
                <dd className="mt-1 text-sm text-slate-400">
                  CPU, memória, temperatura, tráfego de rede e ping para servidores e switches; registro de data da perda e log detalhado para periféricos.
                </dd>
              </div>
            </div>

            <div className="flex gap-4">
              <Mail className="w-5 h-5 text-sky-400 shrink-0 mt-0.5" aria-hidden="true" />
              <div>
                <dt className="text-sm font-semibold text-white">
                  Alertas por ativo e recuperação por código
                </dt>
                <dd className="mt-1 text-sm text-slate-400">
                  Defina alertas somente na tela, por e-mail ou ambos para cada equipamento, além de redefinição de senha via código de 6 dígitos.
                </dd>
              </div>
            </div>
          </dl>
        </div>

        <p className="mt-12 text-xs text-slate-400">
          Banco de dados local SQLite · Compatível com navegadores desktop e Google Chrome mobile
        </p>
      </aside>

      {/* Right Authentication Workspace */}
      <main className="lg:col-span-7 flex items-center justify-center p-6 sm:p-10 lg:p-16">
        <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl p-6 sm:p-8">
          {mode === 'setup' && (
            <div>
              <div className="flex items-center gap-2 text-xs font-medium text-sky-700">
                <UserCheck className="w-4 h-4" aria-hidden="true" />
                <span>Primeiro acesso local</span>
              </div>
              <h2 className="mt-2 font-display text-2xl font-semibold text-slate-900">
                Configurar Administrador Local
              </h2>
              <p className="mt-2 text-sm text-slate-600 leading-relaxed">
                Defina os dados e a senha do usuário <strong className="font-mono text-slate-900">admin</strong>. Todo o cadastro de demais usuários será feito posteriormente por esta conta.
              </p>

              {error && (
                <div role="alert" className="mt-4 p-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-700">
                  {error}
                </div>
              )}

              <form onSubmit={handleAdminSetup} className="mt-6 space-y-4">
                <div>
                  <label htmlFor="setup-login" className="block text-sm font-medium text-slate-700">
                    ID de Login
                  </label>
                  <input
                    id="setup-login"
                    type="text"
                    value="admin"
                    disabled
                    className="mt-1.5 w-full rounded-lg border border-slate-200 bg-slate-100 px-3.5 py-2.5 text-sm font-mono text-slate-600"
                  />
                </div>

                <div>
                  <label htmlFor="setup-name" className="block text-sm font-medium text-slate-700">
                    Nome completo
                  </label>
                  <input
                    id="setup-name"
                    type="text"
                    required
                    value={setupName}
                    onChange={(e) => setSetupName(e.target.value)}
                    className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-sky-600 focus:outline-none focus:ring-2 focus:ring-sky-600/20"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="setup-email" className="block text-sm font-medium text-slate-700">
                      E-mail
                    </label>
                    <input
                      id="setup-email"
                      type="email"
                      required
                      value={setupEmail}
                      onChange={(e) => setSetupEmail(e.target.value)}
                      className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-sky-600 focus:outline-none focus:ring-2 focus:ring-sky-600/20"
                    />
                  </div>
                  <div>
                    <label htmlFor="setup-dept" className="block text-sm font-medium text-slate-700">
                      Setor
                    </label>
                    <input
                      id="setup-dept"
                      type="text"
                      required
                      value={setupDepartment}
                      onChange={(e) => setSetupDepartment(e.target.value)}
                      className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-sky-600 focus:outline-none focus:ring-2 focus:ring-sky-600/20"
                    />
                  </div>
                </div>

                <div>
                  <label htmlFor="setup-password" className="block text-sm font-medium text-slate-700">
                    Senha do administrador (mín. 6 caracteres)
                  </label>
                  <input
                    id="setup-password"
                    type="password"
                    required
                    minLength={6}
                    autoComplete="new-password"
                    value={setupPassword}
                    onChange={(e) => setSetupPassword(e.target.value)}
                    placeholder="Defina uma senha forte"
                    className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-sky-600 focus:outline-none focus:ring-2 focus:ring-sky-600/20"
                  />
                </div>

                <div>
                  <label htmlFor="setup-confirm" className="block text-sm font-medium text-slate-700">
                    Confirmar senha
                  </label>
                  <input
                    id="setup-confirm"
                    type="password"
                    required
                    minLength={6}
                    autoComplete="new-password"
                    value={setupConfirm}
                    onChange={(e) => setSetupConfirm(e.target.value)}
                    placeholder="Repita a senha"
                    className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-sky-600 focus:outline-none focus:ring-2 focus:ring-sky-600/20"
                  />
                </div>

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full min-h-[44px] px-4 py-2.5 rounded-lg bg-sky-600 text-white text-sm font-semibold hover:bg-sky-700 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
                >
                  {loading ? 'Configurando...' : 'Criar Administrador e Entrar'}
                </button>
              </form>
            </div>
          )}

          {mode === 'login' && (
            <div>
              <div className="flex items-center gap-2 text-xs font-medium text-slate-500">
                <Lock className="w-4 h-4 text-slate-400" aria-hidden="true" />
                <span>Acesso restrito a usuários cadastrados pelo administrador</span>
              </div>
              <h2 className="mt-2 font-display text-2xl font-semibold text-slate-900">
                Entrar no NetPulse Local
              </h2>
              <p className="mt-1.5 text-sm text-slate-600">
                Utilize seu ID de login ou e-mail corporativo para acessar o painel.
              </p>

              {infoMessage && (
                <div role="status" className="mt-4 p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-sm text-emerald-800 flex items-start gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{infoMessage}</span>
                </div>
              )}

              {error && (
                <div role="alert" className="mt-4 p-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-700">
                  {error}
                </div>
              )}

              <form onSubmit={handleLogin} className="mt-6 space-y-4">
                <div>
                  <label htmlFor="login-id" className="block text-sm font-medium text-slate-700">
                    ID de Login ou E-mail
                  </label>
                  <input
                    id="login-id"
                    type="text"
                    required
                    autoComplete="username"
                    value={loginId}
                    onChange={(e) => setLoginId(e.target.value)}
                    placeholder="ex.: admin ou joao.silva"
                    className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-sky-600 focus:outline-none focus:ring-2 focus:ring-sky-600/20"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between">
                    <label htmlFor="login-password" className="block text-sm font-medium text-slate-700">
                      Senha
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        resetMessages();
                        setRecoverIdentifier(loginId);
                        setMode('recover_request');
                      }}
                      className="text-xs font-medium text-sky-700 hover:text-sky-800 hover:underline cursor-pointer whitespace-nowrap"
                    >
                      Recuperar senha por e-mail
                    </button>
                  </div>
                  <input
                    id="login-password"
                    type="password"
                    required
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Digite sua senha"
                    className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-sky-600 focus:outline-none focus:ring-2 focus:ring-sky-600/20"
                  />
                </div>

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full min-h-[44px] px-4 py-2.5 rounded-lg bg-sky-600 text-white text-sm font-semibold hover:bg-sky-700 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
                >
                  {loading ? 'Autenticando...' : 'Entrar no Sistema'}
                </button>
              </form>

              <p className="mt-6 pt-5 border-t border-slate-200 text-xs text-slate-500 leading-relaxed">
                Não possui acesso? Solicite ao administrador local o cadastro do seu ID de login e nível de permissão.
              </p>
            </div>
          )}

          {mode === 'recover_request' && (
            <div>
              <button
                type="button"
                onClick={() => {
                  resetMessages();
                  setMode('login');
                }}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Voltar ao login</span>
              </button>

              <h2 className="mt-3 font-display text-2xl font-semibold text-slate-900">
                Recuperação de Senha
              </h2>
              <p className="mt-1.5 text-sm text-slate-600">
                Informe seu ID de login ou e-mail. Geraremos um código de 6 dígitos válido por 15 minutos.
              </p>

              {!smtpConfigured && (
                <p className="mt-3 text-xs text-slate-500 bg-slate-50 border border-slate-200 rounded-lg p-3">
                  Modo local: sem servidor SMTP configurado, o e-mail com o código é gravado na Caixa de E-mails Local visível para o administrador.
                </p>
              )}

              {error && (
                <div role="alert" className="mt-4 p-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-700">
                  {error}
                </div>
              )}

              <form onSubmit={handleRequestRecovery} className="mt-5 space-y-4">
                <div>
                  <label htmlFor="recover-id" className="block text-sm font-medium text-slate-700">
                    ID de Login ou E-mail cadastrado
                  </label>
                  <input
                    id="recover-id"
                    type="text"
                    required
                    value={recoverIdentifier}
                    onChange={(e) => setRecoverIdentifier(e.target.value)}
                    placeholder="ex.: joao.silva ou joao@empresa.local"
                    className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-sky-600 focus:outline-none focus:ring-2 focus:ring-sky-600/20"
                  />
                </div>

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full min-h-[44px] px-4 py-2.5 rounded-lg bg-sky-600 text-white text-sm font-semibold hover:bg-sky-700 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
                >
                  {loading ? 'Gerando código...' : 'Enviar Código de Verificação'}
                </button>
              </form>
            </div>
          )}

          {mode === 'recover_confirm' && (
            <div>
              <button
                type="button"
                onClick={() => {
                  resetMessages();
                  setMode('recover_request');
                }}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Alterar identificador</span>
              </button>

              <div className="mt-3 flex items-center gap-2 text-xs font-medium text-sky-700">
                <KeyRound className="w-4 h-4" aria-hidden="true" />
                <span>Validação do código de 6 dígitos</span>
              </div>
              <h2 className="mt-1 font-display text-2xl font-semibold text-slate-900">
                Definir Nova Senha
              </h2>

              {infoMessage && (
                <div role="status" className="mt-3 p-3 rounded-lg bg-sky-50 border border-sky-200 text-sm text-sky-900">
                  {infoMessage}
                </div>
              )}

              {error && (
                <div role="alert" className="mt-3 p-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-700">
                  {error}
                </div>
              )}

              <form onSubmit={handleConfirmRecovery} className="mt-5 space-y-4">
                <div>
                  <label htmlFor="recover-code" className="block text-sm font-medium text-slate-700">
                    Código recebido por e-mail (6 dígitos)
                  </label>
                  <input
                    id="recover-code"
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    required
                    value={recoverCode}
                    onChange={(e) => setRecoverCode(e.target.value.replace(/\D/g, ''))}
                    placeholder="000000"
                    className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-base font-mono tracking-widest text-slate-900 focus:border-sky-600 focus:outline-none focus:ring-2 focus:ring-sky-600/20"
                  />
                </div>

                <div>
                  <label htmlFor="recover-new-pass" className="block text-sm font-medium text-slate-700">
                    Nova senha
                  </label>
                  <input
                    id="recover-new-pass"
                    type="password"
                    required
                    minLength={6}
                    autoComplete="new-password"
                    value={recoverNewPassword}
                    onChange={(e) => setRecoverNewPassword(e.target.value)}
                    placeholder="Mínimo 6 caracteres"
                    className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-sky-600 focus:outline-none focus:ring-2 focus:ring-sky-600/20"
                  />
                </div>

                <div>
                  <label htmlFor="recover-confirm-pass" className="block text-sm font-medium text-slate-700">
                    Confirmar nova senha
                  </label>
                  <input
                    id="recover-confirm-pass"
                    type="password"
                    required
                    minLength={6}
                    autoComplete="new-password"
                    value={recoverConfirmPassword}
                    onChange={(e) => setRecoverConfirmPassword(e.target.value)}
                    placeholder="Repita a nova senha"
                    className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-sky-600 focus:outline-none focus:ring-2 focus:ring-sky-600/20"
                  />
                </div>

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full min-h-[44px] px-4 py-2.5 rounded-lg bg-sky-600 text-white text-sm font-semibold hover:bg-sky-700 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
                >
                  {loading ? 'Validando...' : 'Redefinir Senha'}
                </button>
              </form>
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
