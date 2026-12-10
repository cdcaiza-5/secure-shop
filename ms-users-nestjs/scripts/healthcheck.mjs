import { readFileSync } from 'node:fs';
import https from 'node:https';

const port = Number(process.env.PORT ?? 3001);
const path = '/api/v1/health';
const timeout = setTimeout(() => process.exit(1), 4000);

function done(ok) {
  clearTimeout(timeout);
  process.exit(ok ? 0 : 1);
}

if (process.env.MTLS_ENABLED !== 'true') {
  fetch(`http://127.0.0.1:${port}${path}`)
    .then(response => done(response.ok))
    .catch(() => done(false));
} else {
  const request = https.request({
    host: '127.0.0.1',
    port,
    path,
    method: 'GET',
    key: readFileSync(process.env.TLS_KEY_FILE),
    cert: readFileSync(process.env.TLS_CERT_FILE),
    ca: readFileSync(process.env.TLS_CA_FILE),
    servername: 'users',
  }, response => {
    response.resume();
    done(response.statusCode === 200);
  });
  request.on('error', () => done(false));
  request.end();
}