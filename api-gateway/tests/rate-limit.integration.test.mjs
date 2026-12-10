import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(fileURLToPath(new URL('../../', import.meta.url)));
const generalBurst = 30;
const orderCreationBurst = 3;
let testSubnet;
let clientAddresses = [];
const composeEnvFile = existsSync(resolve(repoRoot, '.env')) ? '.env' : '.env.example';
let dockerClientImage = process.env.SECURESHOP_RATE_TEST_IMAGE;
const caPath = resolve(repoRoot, 'credentials/public/ca.crt').replaceAll('\\', '/');
const networkName = `secureshop-rate-test-${process.pid}`;
const clientNames = Array.from({ length: 8 }, (_, index) => `${networkName}-client-${index}`);
let gatewayId;
let gatewayTestIp;
let connectedGateway = false;
let networkCreated = false;

function ipv4Number(address) {
  return address.split('.').reduce((result, octet) => ((result << 8) | Number(octet)) >>> 0, 0);
}

function ipv4Range(cidr) {
  const [address, prefixText] = cidr.split('/');
  if (address.split('.').length !== 4) return undefined;
  const prefix = Number(prefixText ?? 32);
  if (!Number.isInteger(prefix) || prefix < 0 || prefix > 32) return undefined;
  const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
  const start = (ipv4Number(address) & mask) >>> 0;
  return { start, end: (start | (~mask >>> 0)) >>> 0 };
}

function selectTestSubnet() {
  const networkIds = docker(['network', 'ls', '-q']).stdout.split(/\r?\n/).filter(Boolean);
  const allocated = networkIds.flatMap((id) => {
    const configs = JSON.parse(docker(['network', 'inspect', '--format', '{{json .IPAM.Config}}', id]).stdout || '[]') ?? [];
    return configs.map((config) => ipv4Range(config.Subnet)).filter(Boolean);
  });

  for (let offset = 0; offset < 256; offset += 1) {
    const thirdOctet = (process.pid + offset) % 256;
    const subnet = `198.18.${thirdOctet}.0/24`;
    const candidate = ipv4Range(subnet);
    if (allocated.every((range) => candidate.end < range.start || candidate.start > range.end)) return subnet;
  }
  throw new Error('No se encontró una subred IPv4 libre en 198.18.0.0/16 para la prueba efímera.');
}

function docker(args, { allowFailure = false, input, timeout = 120_000 } = {}) {
  const result = spawnSync('docker', args, {
    cwd: repoRoot,
    encoding: 'utf8',
    input,
    timeout,
    windowsHide: true,
  });
  if (result.error) throw result.error;
  if (!allowFailure && result.status !== 0) {
    throw new Error(`docker ${args.join(' ')} failed: ${result.stderr || result.stdout}`);
  }
  return { status: result.status, stdout: result.stdout.trim(), stderr: result.stderr.trim() };
}

function setup() {
  const compose = ['compose', '--env-file', composeEnvFile, '-f', 'compose.yaml'];
  const gateway = docker([...compose, 'ps', '-q', 'gateway']).stdout;
  assert.ok(gateway, 'Levanta gateway con Docker Compose antes de ejecutar esta prueba.');
  gatewayId = gateway.split(/\s+/)[0];
  assert.equal(docker(['inspect', '--format', '{{.State.Running}}', gatewayId]).stdout, 'true', 'gateway debe estar activo');
  if (!dockerClientImage) {
    const users = docker([...compose, 'ps', '-q', 'users']).stdout;
    assert.ok(users, 'Levanta User Service antes de ejecutar esta prueba.');
    dockerClientImage = docker(['inspect', '--format', '{{.Config.Image}}', users]).stdout;
  }
  docker(['image', 'inspect', dockerClientImage]);

  testSubnet = selectTestSubnet();
  const testPrefix = testSubnet.split('.').slice(0, 3).join('.');
  clientAddresses = Array.from({ length: 8 }, (_, index) => `${testPrefix}.${10 + index}`);
  gatewayTestIp = `${testPrefix}.2`;
  docker(['network', 'create', '--driver', 'bridge', '--subnet', testSubnet, networkName]);
  networkCreated = true;
  docker(['network', 'connect', '--ip', gatewayTestIp, networkName, gatewayId]);
  connectedGateway = true;

  for (let index = 0; index < clientNames.length; index += 1) {
    docker([
      'run', '-d', '--name', clientNames[index], '--network', networkName,
      '--ip', clientAddresses[index], '--mount',
      `type=bind,source=${caPath},target=/tmp/ca.crt,readonly`,
      '--entrypoint', 'node', dockerClientImage, '-e', 'setInterval(() => {}, 1 << 30)',
    ]);
  }
}

function cleanup() {
  for (const clientName of clientNames) {
    docker(['rm', '--force', clientName], { allowFailure: true });
  }
  if (connectedGateway && gatewayId) {
    docker(['network', 'disconnect', networkName, gatewayId], { allowFailure: true });
  }
  if (networkCreated) {
    docker(['network', 'rm', networkName], { allowFailure: true });
  }
}

const requestScript = `
const https = require('node:https');
const fs = require('node:fs');
const cases = JSON.parse(Buffer.from(process.argv[1], 'base64').toString('utf8'));
const ca = fs.readFileSync('/tmp/ca.crt');
function send(item) {
  return new Promise((resolve, reject) => {
    const headers = { host: 'localhost:8443', connection: 'close' };
    let body;
    if (item.body !== undefined) {
      body = JSON.stringify(item.body);
      headers['content-type'] = 'application/json';
      headers['content-length'] = Buffer.byteLength(body);
    }
    if (item.forwardedFor) headers['x-forwarded-for'] = item.forwardedFor;
    const request = https.request({
      hostname: item.gatewayIp,
      port: 8443,
      path: item.path,
      method: item.method ?? 'GET',
      ca,
      servername: 'localhost',
      headers,
      timeout: 20000,
    }, (response) => {
      let responseBody = '';
      response.setEncoding('utf8');
      response.on('data', (chunk) => { if (responseBody.length < 2048) responseBody += chunk; });
      response.on('end', () => {
        const contentType = String(response.headers['content-type'] ?? '');
        const normalizedBody = responseBody.trim();
        resolve({
          status: response.statusCode ?? 0,
          gatewayRateLimit: response.statusCode === 429 && normalizedBody === 'Too Many Requests',
          responseType: contentType,
          responseKind: normalizedBody === 'Too Many Requests' ? 'rate-limit-text'
            : normalizedBody.startsWith('{') ? 'json' : 'other',
        });
      });
    });
    request.on('timeout', () => request.destroy(new Error('request timed out')));
    request.on('error', reject);
    request.end(body);
  });
}
Promise.all(cases.map(send)).then((results) => console.log(JSON.stringify(results))).catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
`;

function requests(clientIndex, cases) {
  const encodedCases = Buffer.from(JSON.stringify(cases.map((item) => ({ ...item, gatewayIp: gatewayTestIp })))).toString('base64');
  const output = docker(['exec', clientNames[clientIndex], 'node', '-e', requestScript, encodedCases], { timeout: 90_000 }).stdout;
  return JSON.parse(output.split(/\r?\n/).at(-1));
}

function repeated(path, count, options = {}) {
  return Array.from({ length: count }, () => ({ path, ...options }));
}

function assertOnlyGateway429(results, expectedCount, message) {
  const limited = results.filter((result) => result.status === 429);
  assert.equal(limited.length, expectedCount, `${message}: se esperaban ${expectedCount} respuestas 429, se recibieron ${limited.length}`);
  assert.ok(limited.every((result) => result.gatewayRateLimit), `${message}: se esperaba el cuerpo 429 emitido por Traefik: ${JSON.stringify(limited.map(({ responseType, responseKind }) => ({ responseType, responseKind })))}`);
}

before(setup);
after(cleanup);

test('HTTPS, mTLS a los servicios y frontend conservan las rutas', () => {
  const results = requests(7, [
    { path: '/api/v1/health' },
    { path: '/api/v1/health/products' },
    { path: '/api/v1/health/orders' },
    { path: '/auth/login' },
  ]);
  assert.deepEqual(results.map((result) => result.status), [200, 200, 200, 200]);
});

test('el límite general protege productos y separa IPs; X-Forwarded-For no lo evade', () => {
  const clientA = requests(0, repeated('/api/v1/products', generalBurst + 1));
  assertOnlyGateway429(clientA, 1, 'Product Service debe tener el límite general');
  assert.ok(clientA.filter((result) => result.status !== 429).every((result) => result.status === 307), 'Product Service debe conservar la redirección al endpoint con barra final antes del límite');

  const clientB = requests(1, [{ path: '/api/v1/products' }]);
  assert.equal(clientB[0].status, 307, 'La IP B debe seguir atendida después de agotar la cuota de A');

  const spoofedAsA = requests(5, repeated('/api/v1/products', generalBurst + 1, {
    forwardedFor: clientAddresses[0],
  }));
  assertOnlyGateway429(spoofedAsA, 1, 'X-Forwarded-For falsificado no debe compartir ni evadir el contador de A');
  assert.ok(spoofedAsA.filter((result) => result.status !== 429).every((result) => result.status === 307), 'El cliente con X-Forwarded-For manipulado debe llegar al servicio con su propia identidad de origen');
});

test('las rutas de Order Service reciben el límite general', () => {
  const results = requests(2, repeated('/api/v1/orders', generalBurst + 1));
  assertOnlyGateway429(results, 1, 'GET de pedidos debe tener el límite general');
  assert.ok(results.filter((result) => result.status !== 429).every((result) => result.status === 401), 'Order Service debe seguir respondiendo antes del límite');
});

test('GET de pedidos no hereda el límite estricto de creación', () => {
  const results = requests(3, repeated('/api/v1/orders', orderCreationBurst + 1));
  assertOnlyGateway429(results, 0, 'GET /api/v1/orders debe permitir más que el burst de creación');
  assert.ok(results.every((result) => result.status === 401), 'Las lecturas deben seguir llegando a Order Service');
});

test('POST /api/v1/orders usa su límite más estricto y el router específico tiene prioridad', () => {
  const results = requests(4, repeated('/api/v1/orders', orderCreationBurst + 1, {
    method: 'POST',
    body: {},
  }));
  assertOnlyGateway429(results, 1, 'POST /api/v1/orders debe rechazar al superar su burst');
  assert.ok(results.filter((result) => result.status !== 429).every((result) => result.status === 401), 'Las creaciones de prueba sin JWT deben seguir rechazadas por Order Service');
});

test('User Service recibe el límite general y mantiene el límite de login propio', () => {
  const general = requests(6, repeated('/api/v1/users', generalBurst + 1));
  assertOnlyGateway429(general, 1, 'Las rutas de usuarios deben tener el límite general');
  assert.ok(general.filter((result) => result.status !== 429).every((result) => result.status === 401), 'User Service debe seguir respondiendo antes del límite');

  const loginCases = Array.from({ length: 6 }, (_, index) => ({
    path: '/api/v1/auth/login',
    method: 'POST',
    body: { identifier: `rate-limit-probe-${index}@example.invalid`, password: 'invalid' },
  }));
  const login = requests(7, loginCases);
  assert.deepEqual(login.slice(0, 5).map((result) => result.status), [401, 401, 401, 401, 401]);
  assert.equal(login[5].status, 429);
  assert.equal(login[5].gatewayRateLimit, false, 'El sexto login debe conservar el 429 del limitador existente de User Service');
});
