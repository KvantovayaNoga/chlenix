// ============================================================
// Страница подтверждения адреса e-mail (/verify-email?token=...).
// Открывается по кнопке/ссылке из письма. Работает БЕЗ авторизации:
// токен одноразовый, пользователь может подтвердить адрес даже до
// первого входа. После успеха — переход на /login.
// ============================================================
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useLocation } from '../router';
import { api, ApiError } from '../api/client';
import { MailCheck, MailX, Loader2, Building2 } from 'lucide-react';

export function VerifyEmailPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const [status, setStatus] = useState<'pending' | 'ok' | 'error'>('pending');
  const [message, setMessage] = useState('Проверяем ссылку…');
  const ranOnce = useRef(false);

  useEffect(() => {
    // StrictMode/double-render защита: токен одноразовый, повторный запрос
    // вернул бы «ссылка недействительна».
    if (ranOnce.current) return;
    ranOnce.current = true;

    void (async () => {
      const params = new URLSearchParams(location.search || window.location.search);
      const token = params.get('token') || '';
      if (!token) {
        setStatus('error');
        setMessage('Ссылка не содержит токена. Запросите новое письмо подтверждения.');
        return;
      }
      try {
        const res = await api.post<{ ok: boolean; message?: string }>('/auth/verify-email', { token });
        setStatus('ok');
        setMessage(res.message ?? 'Адрес электронной почты подтверждён. Теперь вы можете войти в систему.');
        setTimeout(() => navigate('/login', { replace: true }), 4000);
      } catch (e) {
        setStatus('error');
        setMessage(e instanceof ApiError ? e.message : 'Сервер недоступен. Повторите попытку позже.');
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-100 via-indigo-50 to-slate-100 dark:from-slate-900 dark:via-indigo-950 dark:to-slate-900 flex items-center justify-center p-4">
      <div className="w-full max-w-md text-center">
        <div className="inline-flex items-center justify-center w-16 h-16 bg-indigo-500 rounded-2xl mb-6 shadow-xl shadow-indigo-500/30">
          <Building2 className="w-8 h-8 text-white" />
        </div>
        <div className="bg-white dark:bg-gray-800 rounded-2xl shadow-2xl p-8 border border-gray-200 dark:border-gray-700">
          <h1 className="text-2xl font-bold text-gray-900 dark:text-gray-200 mb-6">Подтверждение e-mail</h1>
          <div
            className={`mx-auto mb-5 flex h-16 w-16 items-center justify-center rounded-full ${
              status === 'ok'
                ? 'bg-emerald-100 dark:bg-emerald-900/40 text-emerald-600 dark:text-emerald-300'
                : status === 'error'
                  ? 'bg-red-100 dark:bg-red-900/40 text-red-600 dark:text-red-300'
                  : 'bg-indigo-100 dark:bg-indigo-900/40 text-indigo-600 dark:text-indigo-300'
            }`}
          >
            {status === 'pending' && <Loader2 className="h-8 w-8 animate-spin" />}
            {status === 'ok' && <MailCheck className="h-8 w-8" />}
            {status === 'error' && <MailX className="h-8 w-8" />}
          </div>
          <p
            className={`text-sm leading-relaxed ${
              status === 'error' ? 'text-red-600 dark:text-red-300' : 'text-gray-700 dark:text-gray-300'
            }`}
          >
            {message}
          </p>
          {status === 'ok' && (
            <p className="mt-3 text-xs text-gray-500 dark:text-gray-400">Перенаправляем на страницу входа…</p>
          )}
          <div className="mt-8">
            <Link
              to="/login"
              className="inline-block bg-indigo-600 text-white px-6 py-2.5 rounded-xl font-medium hover:bg-indigo-700 transition-colors"
            >
              Перейти ко входу
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
