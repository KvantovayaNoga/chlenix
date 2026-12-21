// Интеграционный тест SMTP-клиента (STARTTLS + AUTH LOGIN) против фейк-сервера.
const net = require('net');
const tls = require('tls');
const fs = require('fs');
let steps = [];
if (!fs.existsSync('test-key.pem')) {
  require('child_process').execSync('openssl req -x509 -newkey rsa:2048 -keyout test-key.pem -out test-cert.pem -days 2 -nodes -subj "/CN=localhost" 2>/dev/null');
}
const key = fs.readFileSync('test-key.pem'), cert = fs.readFileSync('test-cert.pem');

function makeHandler(send) {
  let authStage = 0, dataMode = false, buf = '';
  return (d) => {
    if (dataMode) { buf += d.toString(); if (buf.includes('\r\n.\r\n')) { dataMode = false; buf = ''; steps.push('DATA_FULL'); send('250 OK queued\r\n'); } return; }
    const cmd = d.toString().trim().split(' ')[0].toUpperCase();
    steps.push(cmd);
    if (cmd === 'EHLO') send('250-fake\r\n250 STARTTLS AUTH PLAIN LOGIN\r\n');
    else if (cmd === 'AUTH') { authStage = 1; send('334 ' + Buffer.from('Username:').toString('base64') + '\r\n'); }
    else if (authStage === 1) { authStage = 2; send('334 ' + Buffer.from('Password:').toString('base64') + '\r\n'); }
    else if (authStage === 2) { authStage = 0; send('235 authenticated\r\n'); }
    else if (cmd === 'MAIL' || cmd === 'RCPT') send('250 OK\r\n');
    else if (cmd === 'DATA') { dataMode = true; send('354 go\r\n'); }
    else if (cmd === 'QUIT') send('221 bye\r\n');
    else send('250 ok\r\n');
  };
}

const server = net.createServer((sock) => {
  sock.write('220 fake ESMTP\r\n');
  let handler = makeHandler((s) => sock.write(s));
  sock.on('data', (d) => {
    // Перехват STARTTLS: отвечаем 220 и переключаемся на TLS
    if (!sock.destroyed && d.toString().toUpperCase().startsWith('STARTTLS')) {
      steps.push('STARTTLS');
      sock.removeAllListeners('data');
      sock.write('220 ready\r\n');
      const tsock = new tls.TLSSocket(sock, { isServer: true, key, cert });
      tsock.on('secureConnect', () => { tsock.on('data', makeHandler((s) => tsock.write(s))); });
      return;
    }
    handler(d);
  });
});

server.listen(2525, async () => {
  process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
  process.env.SMTP_HOST = '127.0.0.1'; process.env.SMTP_PORT = '2525'; process.env.SMTP_SECURE = 'false';
  process.env.SMTP_USER = 'user@test.local'; process.env.SMTP_PASS = 'pass'; process.env.MAIL_FROM = 'user@test.local';
  const m = require('./dist_test/mailer.cjs');
  try {
    await m.sendEmail('dest@example.com', 'Тест темы', '<p>Привет</p>', 'Привет');
    console.log('SEND_OK steps=' + JSON.stringify(steps));
  } catch (e) { console.log('SEND_FAIL:', e.message, 'steps=' + JSON.stringify(steps)); process.exitCode = 1; }
  finally { server.close(); }
});
