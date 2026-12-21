import { useState } from 'react';
import { Link, useNavigate } from '../router';
import { useAuthStore } from '../store/authStore';
import { api } from '../api/client';
import { Building2, LogIn, Eye, EyeOff, MailWarning, RefreshCw } from 'lucide-react';

export function LoginPage() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  // E-mail не подтверждён (403 EMAIL_NOT_VERIFIED): показываем отдельный
  // баннер с кнопкой повторной отправки письма вместо голой красной ошибки.
  const [needsVerification, setNeedsVerification] = useState(false);
  const [resending, setResending] = useState(false);
  const [resent, setResent] = useState('');
  // sessionNotice — причина мгновенного сброса сессии (например, админ
  // заблокировал учётную запись пользователя — п.4). Показываем баннером и
  // очищаем, чтобы сообщение не повторялось после повторного входа.
  const { login, sessionNotice, clearSessionNotice } = useAuthStore();
  const navigate = useNavigate();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNeedsVerification(false);
    setResent('');
    setLoading(true);
    const result = await login(email, password);
    setLoading(false);
    if (result.success) {
      navigate('/servers');
    } else {
      setError(result.error || 'Ошибка входа');
      if (result.needsVerification) setNeedsVerification(true);
    }
  };

  const handleResend = async () => {
    if (!email) return;
    setResending(true);
    setResent('');
    try {
      await api.post('/auth/resend-code', { email });
      setResent('Письмо с новой ссылкой подтверждения отправлено. Проверьте почту (и папку «Спам»). Ссылка действует 24 часа.');
    } catch {
      setResent('Не удалось отправить письмо. Проверьте настройки SMTP в админ-панели или обратитесь к администратору.');
    } finally {
      setResending(false);
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-100 via-indigo-50 to-slate-100 dark:from-slate-900 dark:via-indigo-950 dark:to-slate-900 flex items-center justify-center p-4">
      <div className="w-full max-w-md">
        {/* Logo */}
        <div className="text-center mb-8">
          <div className="inline-flex items-center justify-center w-16 h-16 bg-indigo-500 rounded-2xl mb-4 shadow-xl shadow-indigo-500/30">
            <Building2 className="w-8 h-8 text-white" />
          </div>
          <h1 className="text-3xl font-bold text-slate-900 dark:text-white">Chlenix</h1>
        </div>

        {/* Form */}
        <div className="bg-white dark:bg-gray-800 rounded-2xl shadow-2xl p-8 border border-gray-200 dark:border-gray-700">
          <h2 className="text-2xl font-bold text-gray-900 dark:text-gray-200 mb-6">Вход в систему</h2>

          {sessionNotice && (
            <div className="mb-4 p-3 bg-amber-50 dark:bg-amber-900/30 border border-amber-200 dark:border-amber-800 rounded-lg text-amber-700 dark:text-amber-300 text-sm">
              {sessionNotice}
              <button
                type="button"
                onClick={() => clearSessionNotice()}
                className="ml-2 text-xs underline opacity-70 hover:opacity-100"
              >
                скрыть
              </button>
            </div>
          )}

          {error && (
            <div className="mb-4 p-3 bg-red-50 dark:bg-red-900/30 border border-red-200 dark:border-red-800 rounded-lg text-red-600 dark:text-red-300 text-sm">
              {error}
            </div>
          )}

          {needsVerification && (
            <div className="mb-4 p-4 bg-indigo-50 dark:bg-indigo-900/20 border border-indigo-200 dark:border-indigo-800 rounded-lg text-sm space-y-3">
              <div className="flex items-start gap-2 text-indigo-700 dark:text-indigo-300">
                <MailWarning className="w-5 h-5 shrink-0 mt-0.5" />
                <div>
                  <p className="font-medium">Требуется подтвердить e-mail</p>
                  <p className="mt-1 text-indigo-600/90 dark:text-indigo-300/80">
                    Мы отправили письмо со ссылкой «Подтвердить e-mail» на указанный адрес.
                    Откройте её в письме — после подтверждения вход станет доступен.
                  </p>
                </div>
              </div>
              {resent && <p className="text-xs text-gray-600 dark:text-gray-300">{resent}</p>}
              <button
                type="button"
                onClick={() => void handleResend()}
                disabled={resending}
                className="inline-flex items-center gap-2 text-xs font-medium text-indigo-700 dark:text-indigo-300 underline underline-offset-2 hover:opacity-80 disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${resending ? 'animate-spin' : ''}`} />
                {resending ? 'Отправляем…' : 'Отправить письмо повторно'}
              </button>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-5">
            <div>
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                Email
              </label>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full px-4 py-3 border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-700 text-gray-900 dark:text-gray-200 rounded-xl focus:ring-2 focus:ring-indigo-500 focus:border-transparent transition-all outline-none placeholder-gray-400 dark:placeholder-gray-500"
                placeholder="your@email.com"
                required
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                Пароль
              </label>
              <div className="relative">
                <input
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full px-4 py-3 border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-700 text-gray-900 dark:text-gray-200 rounded-xl focus:ring-2 focus:ring-indigo-500 focus:border-transparent transition-all outline-none pr-12 placeholder-gray-400 dark:placeholder-gray-500"
                  placeholder="••••••••"
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-300"
                >
                  {showPassword ? <EyeOff className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full bg-indigo-600 text-white py-3 rounded-xl font-medium hover:bg-indigo-700 transition-all duration-200 flex items-center justify-center gap-2 shadow-lg shadow-indigo-600/30 disabled:opacity-60 disabled:cursor-not-allowed"
            >
              <LogIn className="w-5 h-5" />
              {loading ? 'Вход…' : 'Войти'}
            </button>
          </form>

          <div className="mt-6 text-center">
            <p className="text-gray-600 dark:text-gray-400 text-sm">
              Нет аккаунта?{' '}
              <Link to="/register" className="text-indigo-600 dark:text-indigo-400 hover:text-indigo-700 dark:hover:text-indigo-300 font-medium">
                Зарегистрироваться
              </Link>
            </p>
          </div>
        </div>

        {/* Hint */}
        <div className="mt-6 bg-white/70 dark:bg-white/10 backdrop-blur-sm rounded-xl p-4 border border-gray-200 dark:border-white/20">
          <p className="text-slate-600 dark:text-slate-300 text-sm">
            Система предназначена для внутреннего учёта активов организации.
            Если вы устанавливаете сервис впервые —{' '}
            <Link to="/register" className="text-indigo-600 dark:text-indigo-300 hover:text-indigo-700 dark:hover:text-indigo-200 font-medium">
              зарегистрируйте первого пользователя
            </Link>
            : он автоматически получит роль администратора.
          </p>
        </div>
      </div>
    </div>
  );
}
