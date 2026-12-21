// ============================================================
// Отправка почты (SMTP) — подтверждение e-mail и коды 2FA.
// Реализация без внешних зависимостей: STARTTLS/SSL SMTP-клиент на
// node:net / node:tls + node:crypto. Конфигурация через переменные
// окружения (см. .env.example). Если SMTP не настроен, письма не
// отправляются, но функциональность деградирует предсказуемо:
// ссылка подтверждения печатается в лог сервера (dev-режим), а вход
// с 2FA остаётся доступным по резервному способу — администратор может
// отключить 2FA пользователю в админ-панели.
// ============================================================
import * as net from 'node:net';
import * as tls from 'node:tls';
import { createConnection } from 'node:net';

// Конфигурация почты НЕ является неизменяемой: значения переменных окружения
// служат только начальными («bootstrap»). Администратор может менять их «на
// лету» через админ-панель (таблица app_settings, эндпоинты /api/settings/mail)
// — applyRuntimeSettings() перечитывает настройки из БД при старте сервера и
// после каждого сохранения. Новые значения применяются немедленно, БЕЗ
// перезапуска контейнеров.
interface MailConfig {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  pass: string;
  from: string;
  baseUrl: string;
}

const cfg: MailConfig = {
  host: process.env.SMTP_HOST || '',
  port: Number(process.env.SMTP_PORT || 587),
  // secure: true — сразу TLS (обычно порт 465); false — STARTTLS на 587/25
  secure: /^(1|true|yes)$/i.test(process.env.SMTP_SECURE || (Number(process.env.SMTP_PORT || 587) === 465 ? 'true' : 'false')),
  user: process.env.SMTP_USER || '',
  pass: process.env.SMTP_PASS || '',
  from: process.env.MAIL_FROM || process.env.SMTP_USER || 'noreply@localhost',
  baseUrl: (process.env.APP_BASE_URL || '').replace(/\/+$/, ''),
};

// Базовый URL фронтенда для кнопки подтверждения в письме (геттер — чтобы
// учитывались изменения, сделанные администратором через админ-панель)
export function getAppBaseUrl(): string {
  return cfg.baseUrl;
}

export function isSmtpConfigured(): boolean {
  return !!cfg.host;
}

// Публичный снимок конфигурации для админ-панели (пароль не отдаётся наружу —
// только признак «задан»)
export function getMailConfigView() {
  return {
    smtpHost: cfg.host,
    smtpPort: String(cfg.port),
    smtpSecure: cfg.secure ? 'true' : 'false',
    smtpUser: cfg.user,
    smtpPasswordSet: !!cfg.pass,
    mailFrom: cfg.from,
    appBaseUrl: cfg.baseUrl,
  };
}

// Применяет переопределения из таблицы app_settings поверх текущих значений.
// Пустая строка означает «сбросить к значению из переменных окружения».
export async function applyRuntimeSettings(prisma: {
  appSetting: { findMany: (a: any) => Promise<Array<{ key: string; value: string | null }>> };
}): Promise<void> {
  let rows: Array<{ key: string; value: string | null }> = [];
  try {
    rows = await prisma.appSetting.findMany({});
  } catch {
    // Таблица ещё не создана (миграция не применена) — остаёмся на env
    return;
  }
  const m: Record<string, string> = {};
  for (const r of rows) if (r.value !== null && r.value !== '') m[r.key] = r.value;

  const envDefaults: MailConfig = {
    host: process.env.SMTP_HOST || '',
    port: Number(process.env.SMTP_PORT || 587),
    secure: /^(1|true|yes)$/i.test(process.env.SMTP_SECURE || (Number(process.env.SMTP_PORT || 587) === 465 ? 'true' : 'false')),
    user: process.env.SMTP_USER || '',
    pass: process.env.SMTP_PASS || '',
    from: process.env.MAIL_FROM || process.env.SMTP_USER || 'noreply@localhost',
    baseUrl: (process.env.APP_BASE_URL || '').replace(/\/+$/, ''),
  };

  cfg.host = m.smtpHost ?? envDefaults.host;
  cfg.port = m.smtpPort ? Number(m.smtpPort) || envDefaults.port : envDefaults.port;
  // Если администратор явно не переключал чекбокс SSL, режим определяется по
  // порту так же, как при bootstrap из переменных окружения: порт 465 — SMTPS
  // (TLS сразу), 587/25 — STARTTLS. Раньше при сохранении формы без явного
  // smtpSecure всегда включался STARTTLS, и корректные настройки Яндекса на
  // порту 465 («SSL») после любого последующего сохранения молча ломались:
  // TLS-рукопожатие на 465 не проходило, письма не отправлялись, а вход и
  // регистрация оставались заблокированы требованием подтверждения e-mail.
  cfg.secure = m.smtpSecure
    ? /^(1|true|yes)$/i.test(m.smtpSecure)
    : m.smtpPort
      ? Number(m.smtpPort) === 465 || /^(1|true|yes)$/i.test(process.env.SMTP_SECURE || '')
      : envDefaults.secure;
  cfg.user = m.smtpUser ?? envDefaults.user;
  cfg.pass = m.smtpPassword ?? envDefaults.pass;
  cfg.from = m.mailFrom ?? cfg.user ?? envDefaults.from;
  if (!cfg.from) cfg.from = 'noreply@localhost';
  cfg.baseUrl = (m.appBaseUrl ?? envDefaults.baseUrl).replace(/\/+$/, '');
}

function escapeHtml(s: string): string {
  return String(s).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch] as string));
}

function readStream(stream: NodeJS.ReadableStream, onLine: (line: string) => void): () => void {
  let buf = '';
  const onData = (chunk: Buffer | string) => {
    buf += chunk.toString('latin1');
    let idx: number;
    while ((idx = buf.indexOf('\r\n')) >= 0) {
      const line = buf.slice(0, idx);
      buf = buf.slice(idx + 2);
      onLine(line);
    }
  };
  stream.on('data', onData);
  return () => stream.off('data', onData);
}

// Логирование без зависимостей (используется при повторной попытке SMTP)
const log = {
  warn: (...args: unknown[]) => console.warn('[mailer]', ...args),
};

// Минимальный синхронно-стилевой SMTP клиент. ВАЖНО: читает поток ПОЛНОСТЬЮ до
// завершения ответа и возвращает строку (для EHLO — список возможностей через
// \n). Прежняя реализация отписывалась от потока асинхронно и возвращала
// массив строк, из-за чего на реальных серверах (Yandex) возникали рассинхрон
// ответов и падения («письма не уходили»).
async function smtpSession(
  socket: net.Socket | tls.TLSSocket,
  steps: Array<{ cmd?: string; expect: number | number[] }>,
): Promise<string> {
  const expected = (e: number | number[]) => (Array.isArray(e) ? e : [e]);
  for (const step of steps) {
    if (step.cmd !== undefined && step.cmd !== '') {
      await new Promise<void>((resolve, reject) => {
        socket.write(step.cmd! + '\r\n', (err) => (err ? reject(err) : resolve()));
      });
    }
    const reply = await new Promise<string>((resolve, reject) => {
      let acc = '';          // накопленный полный ответ (может быть многострочным)
      const timer = setTimeout(() => { cleanup(); reject(new Error('SMTP timeout')); }, 20_000);
      const cleanup = () => { clearTimeout(timer); off(); };
      const off = readStream(socket, (line) => {
        const code = Number(line.slice(0, 3));
        if (!Number.isFinite(code)) return;   // посторонние строки игнорируем
        acc += (acc ? '\n' : '') + line;
        const last = line.length < 4 || line[3] !== '-'; // "250-..." — не последняя
        if (!last) return;                    // ждём завершения многострочного ответа
        cleanup();                            // ВАЖНО: отписка ДО резолва — нет гонок
        if (expected(step.expect).includes(code)) resolve(acc);
        else reject(new Error(`SMTP error: ${acc}`));
      });
      socket.once('error', (e) => { cleanup(); reject(e); });
      socket.once('close', () => { cleanup(); reject(new Error('SMTP connection closed')); });
    });
    void reply;
  }
  return '';
}

export async function sendEmail(to: string, subject: string, html: string, text?: string): Promise<void> {
  if (!isSmtpConfigured()) {
    log_skip(to, subject, text ?? html);
    return;
  }

  const boundary = '----=_Chlenix_' + Math.random().toString(36).slice(2);
  const headers = [
    `Date: ${new Date().toUTCString()}`,
    `From: ${cfg.from}`,
    `To: ${to}`,
    `Subject: ${subject.replace(/\r?\n/g, ' ')}`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
  ].join('\r\n');
  const body = [
    `--${boundary}`,
    'Content-Type: text/plain; charset=UTF-8',
    '',
    text ?? html.replace(/<[^>]+>/g, ' '),
    `--${boundary}`,
    'Content-Type: text/html; charset=UTF-8',
    '',
    html,
    `--${boundary}--`,
  ].join('\r\n');
  // Заголовки и тело — в UTF-8. SMTP передаёт команды ASCII (\r\n), а письмо
  // целиком отдаётся одним буфером, поэтому кириллица в теме/теле допустима.
  const rawMessage = headers + '\r\n\r\n' + body;

  // Одна полная попытка отправки на текущем сокете (уже TLS-готовом)
  const deliverOnce = async (sock: net.Socket | tls.TLSSocket, ehlo?: string): Promise<void> => {
    // EHLO выполняется ОДИН раз на сессию (после приветствия/STARTTLS); повторный
    // EHLO до отправки — ошибка протокола, из-за которой часть серверов
    // рассинхронизировалась и письма не уходили.
    let caps = ehlo ?? '';
    if (!caps) caps = await smtpSession(sock, [{ cmd: 'EHLO chlenix', expect: 250 }]);
    // AUTH LOGIN (если заданы учётные данные). Механизм LOGIN ищем в списке
    // возможностей («AUTH PLAIN LOGIN»); если объявлен только PLAIN — используем его.
    if (cfg.user && cfg.pass) {
      if (/\bLOGIN\b/i.test(caps)) {
        await smtpSession(sock, [{ cmd: 'AUTH LOGIN', expect: 334 }]);
        await smtpSession(sock, [{ cmd: Buffer.from(cfg.user, 'utf8').toString('base64'), expect: 334 }]);
        await smtpSession(sock, [{ cmd: Buffer.from(cfg.pass, 'utf8').toString('base64'), expect: 235 }]);
      } else if (/\bPLAIN\b/i.test(caps)) {
        const token = Buffer.from('\0' + cfg.user + '\0' + cfg.pass, 'utf8').toString('base64');
        await smtpSession(sock, [{ cmd: `AUTH PLAIN ${token}`, expect: 235 }]);
      } else {
        throw new Error('SMTP-сервер не поддерживает AUTH LOGIN/PLAIN (проверьте логин/порт; для Яндекса — пароль приложения)');
      }
    }
    // 2) конверт + данные. Отправитель должен совпадать с логином ящика —
    // иначе Яндекс отклоняет письмо (553). Если From не задан явно — берём user.
    const fromAddr = cfg.from || cfg.user || 'noreply@localhost';
    await smtpSession(sock, [{ cmd: `MAIL FROM:<${fromAddr}>`, expect: 250 }]);
    await smtpSession(sock, [{ cmd: `RCPT TO:<${to}>`, expect: [250, 251] }]);
    await smtpSession(sock, [{ cmd: 'DATA', expect: 354 }]);
    // Точка в одиночной строке экранируется (dot-stuffing)
    await smtpSession(sock, [{ cmd: rawMessage.replace(/^\./gm, '..') + '\r\n.', expect: 250 }]);
    await smtpSession(sock, [{ cmd: 'QUIT', expect: 221 }]).catch(() => undefined);
  };

  const openPlain = () =>
    new Promise<net.Socket>((resolve, reject) => {
      const s = createConnection({ host: cfg.host, port: cfg.port });
      s.once('connect', () => resolve(s));
      s.once('error', reject);
      s.setTimeout(25_000, () => { s.destroy(); reject(new Error(`SMTP connect timeout (${cfg.host}:${cfg.port})`)); });
    });

  const upgradeTls = (sock: net.Socket, sni: string) =>
    new Promise<tls.TLSSocket>((resolve, reject) => {
      const ts = tls.connect({ socket: sock, servername: sni });
      ts.once('secureConnect', () => resolve(ts));
      ts.once('error', reject);
      ts.setTimeout(25_000, () => { ts.destroy(); reject(new Error('SMTP TLS handshake timeout')); });
    });

  const run = async (): Promise<void> => {
    let socket: net.Socket | tls.TLSSocket;
    if (cfg.secure) {
      // Порты 465/9440 — SMTPS (TLS сразу при подключении)
      socket = await new Promise<tls.TLSSocket>((resolve, reject) => {
        const ts = tls.connect({ host: cfg.host, port: cfg.port, servername: cfg.host });
        ts.once('secureConnect', () => resolve(ts));
        ts.once('error', reject);
        ts.setTimeout(25_000, () => { ts.destroy(); reject(new Error(`SMTP TLS connect timeout (${cfg.host}:${cfg.port})`)); });
      });
    } else {
      socket = await openPlain();
    }
    try {
      // Приветствие сервера
      await smtpSession(socket, [{ expect: 220 }]);
      let prehello = '';
      if (!cfg.secure) {
        // STARTTLS: переход на шифрование внутри того же соединения.
        // Яндекс на 587 требует обязательного TLS перед AUTH. Возможности
        // сервера берём из первого EHLO и проверяем объявление STARTTLS —
        // иначе получаем непонятную ошибку вместо явной подсказки.
        prehello = await smtpSession(socket, [{ cmd: 'EHLO chlenix', expect: 250 }]);
        if (!prehello.toUpperCase().includes('STARTTLS')) {
          throw new Error(`Сервер ${cfg.host}:${cfg.port} не поддерживает STARTTLS — включите «SSL (порт 465)» в настройках почты`);
        }
        await smtpSession(socket, [{ cmd: 'STARTTLS', expect: 220 }]);
        socket = await upgradeTls(socket as net.Socket, cfg.host);
        // После TLS-рукопожатия возможности нужно запросить заново
        prehello = await smtpSession(socket, [{ cmd: 'EHLO chlenix', expect: 250 }]);
      } else {
        prehello = await smtpSession(socket, [{ cmd: 'EHLO chlenix', expect: 250 }]);
      }
      try {
        await deliverOnce(socket, prehello);
      } catch (e) {
        // Сессия после ошибки «грязная» — переподключаемся заново (свежий TLS +
        // EHLO) и повторяем доставку один раз. Это лечит гонку/разрыв
        // соединения, из-за которого письма молча не уходили.
        log.warn?.('SMTP: первая попытка не удалась, переподключаемся', String((e as Error)?.message ?? e));
        try { (socket as any).destroy?.(); } catch {}
        socket = cfg.secure
          ? await new Promise<tls.TLSSocket>((resolve, reject) => {
              const ts = tls.connect({ host: cfg.host, port: cfg.port, servername: cfg.host });
              ts.once('secureConnect', () => resolve(ts));
              ts.once('error', reject);
              ts.setTimeout(25_000, () => { ts.destroy(); reject(new Error('SMTP reconnect timeout')); });
            })
          : await openPlain();
        await smtpSession(socket, [{ expect: 220 }]);
        if (!cfg.secure) {
          const h = await smtpSession(socket, [{ cmd: 'EHLO localhost', expect: 250 }]);
          if (!h.toUpperCase().includes('STARTTLS')) throw new Error('Сервер не поддерживает STARTTLS — включите SSL (порт 465)');
          await smtpSession(socket, [{ cmd: 'STARTTLS', expect: 220 }]);
          socket = await upgradeTls(socket as net.Socket, cfg.host);
        }
        await deliverOnce(socket);
      }
      try { (socket as net.Socket).end(); } catch {}
    } catch (e) {
      try { (socket as net.Socket).destroy(); } catch {}
      throw e;
    }
  };

  await run();
}

// Письмо-шаблон с кнопкой подтверждения
export function verifyEmailHtml(fullName: string, link: string): { subject: string; html: string; text: string } {
  const subject = 'Подтвердите адрес электронной почты — Chlenix';
  const safeName = escapeHtml(fullName);
  const safeLink = escapeHtml(link);
  const html = `<!doctype html><html><body style="font-family:Arial,Helvetica,sans-serif;background:#f1f5f9;padding:24px">
<div style="max-width:520px;margin:0 auto;background:#fff;border-radius:12px;padding:32px;border:1px solid #e2e8f0">
<h2 style="margin:0 0 16px;color:#0f172a">Chlenix — подтверждение e-mail</h2>
<p style="color:#334155">Здравствуйте, ${safeName}!</p>
<p style="color:#334155">Чтобы активировать возможность входа в систему, подтвердите адрес электронной почты. Ссылка действует 24 часа.</p>
<p style="margin:28px 0"><a href="${safeLink}" style="background:#4f46e5;color:#fff;text-decoration:none;padding:12px 28px;border-radius:8px;font-weight:bold;display:inline-block">Подтвердить e-mail</a></p>
<p style="color:#64748b;font-size:12px">Если вы не регистрировались в Chlenix — просто проигнорируйте это письмо.</p>
<p style="color:#94a3b8;font-size:11px;word-break:break-all">Ссылка: ${safeLink}</p>
</div></body></html>`;
  const text = `Здравствуйте, ${fullName}!\n\nПодтвердите адрес электронной почты для входа в Chlenix. Ссылка действует 24 часа:\n\n${link}\n\nЕсли вы не регистрировались — проигнорируйте это письмо.`;
  return { subject, html, text };
}

export function twoFactorHtml(fullName: string, code: string): { subject: string; html: string; text: string } {
  const subject = `Код подтверждения входа — ${code}`;
  const safeName = escapeHtml(fullName);
  const html = `<!doctype html><html><body style="font-family:Arial,Helvetica,sans-serif;background:#f1f5f9;padding:24px">
<div style="max-width:520px;margin:0 auto;background:#fff;border-radius:12px;padding:32px;border:1px solid #e2e8f0">
<h2 style="margin:0 0 16px;color:#0f172a">Chlenix — код двухфакторной аутентификации</h2>
<p style="color:#334155">Здравствуйте, ${safeName}!</p>
<p style="font-size:32px;letter-spacing:8px;font-weight:bold;color:#4f46e5;text-align:center;margin:24px 0">${escapeHtml(code)}</p>
<p style="color:#64748b;font-size:13px">Код действует 10 минут. Никому его не сообщайте. Если вы не пытались войти в систему — немедленно смените пароль.</p>
</div></body></html>`;
  const text = `Здравствуйте, ${fullName}!\n\nВаш код входа в Chlenix: ${code}\nКод действует 10 минут. Если вы не пытались войти — немедленно смените пароль.`;
  return { subject, html, text };
}

function log_skip(to: string, subject: string, content: string) {
  // SMTP не настроен: пишем в лог, чтобы разработчик/админ мог вручную
  // передать пользователю ссылку или код.
  console.log(`[mailer] SMTP не настроен (SMTP_HOST пуст). Письмо «${subject}» для ${to} НЕ отправлено. Содержимое:\n${content.slice(0, 500)}`);
}
