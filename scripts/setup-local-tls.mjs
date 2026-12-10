#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const credentials = join(root, 'credentials');
const publicDir = join(credentials, 'public');
const privateDir = join(credentials, 'private');
const caKey = join(privateDir, 'ca.key');
const caCert = join(publicDir, 'ca.crt');
const productIntegrityKey = join(privateDir, 'product-integrity.key');
const force = process.argv.includes('--force');

const services = [
  { name: 'gateway', dns: ['localhost'], ips: ['127.0.0.1', '::1'] },
  { name: 'traefik', dns: ['traefik'] },
  { name: 'users', dns: ['users', 'localhost'], ips: ['127.0.0.1'] },
  { name: 'products', dns: ['products', 'localhost'], ips: ['127.0.0.1'] },
  { name: 'orders', dns: ['orders', 'localhost'], ips: ['127.0.0.1'] },
  { name: 'users-db', dns: ['users-db', 'localhost'], ips: ['127.0.0.1'] },
  { name: 'product-db', dns: ['product-db', 'localhost'], ips: ['127.0.0.1'] },
  { name: 'order-db', dns: ['order-db', 'localhost'], ips: ['127.0.0.1'] },
];

function openssl(args) {
  execFileSync('openssl', args, { stdio: 'inherit' });
}

function ensureDirectory(path) {
  mkdirSync(path, { recursive: true });
}

function ensureCertificateAuthority() {
  ensureDirectory(publicDir);
  ensureDirectory(privateDir);
  if (force || !exists(caKey) || !exists(caCert)) {
    openssl(['genrsa', '-out', caKey, '3072']);
    chmodSync(caKey, 0o600);
    openssl([
      'req', '-x509', '-new', '-nodes', '-key', caKey, '-sha256', '-days', '3650',
      '-subj', '/CN=SecureShop Local CA',
      '-addext', 'basicConstraints=critical,CA:TRUE',
      '-addext', 'keyUsage=critical,keyCertSign,cRLSign',
      '-out', caCert,
    ]);
  }
}

function ensureProductIntegrityKey() {
  ensureDirectory(privateDir);
  if (!exists(productIntegrityKey)) {
    const key = execFileSync('openssl', ['rand', '-base64', '32'], { encoding: 'utf8' });
    writeFileSync(productIntegrityKey, key, { mode: 0o600 });
  }

  const encodedKey = readFileSync(productIntegrityKey, 'utf8').trim();
  const decodedKey = Buffer.from(encodedKey, 'base64');
  if (decodedKey.length !== 32 || decodedKey.toString('base64') !== encodedKey) {
    throw new Error('credentials/private/product-integrity.key must contain a base64-encoded 32-byte key');
  }
  chmodSync(productIntegrityKey, 0o600);
}

function exists(path) {
  return existsSync(path);
}

function issueCertificate(service) {
  const servicePublic = join(publicDir, service.name);
  const servicePrivate = join(privateDir, service.name);
  ensureDirectory(servicePublic);
  ensureDirectory(servicePrivate);

  const key = join(servicePrivate, 'tls.key');
  const cert = join(servicePublic, 'tls.crt');
  const request = join(servicePrivate, 'tls.csr');
  const extensions = join(servicePrivate, 'tls.ext');

  const subjectAltName = [
    ...service.dns.map(name => `DNS:${name}`),
    ...(service.ips ?? []).map(ip => `IP:${ip}`),
  ].join(',');

  writeFileSync(extensions, [
    'basicConstraints=CA:FALSE',
    'keyUsage=critical,digitalSignature,keyEncipherment',
    'extendedKeyUsage=serverAuth,clientAuth',
    `subjectAltName=${subjectAltName}`,
    '',
  ].join('\n'));

  openssl(['genrsa', '-out', key, '2048']);
  // En Docker Compose local el secreto se monta con el UID del host; los
  // contenedores no root deben poder leerlo. La CA privada sigue en 0600.
  chmodSync(key, 0o644);
  openssl(['req', '-new', '-key', key, '-subj', `/CN=${service.name}`, '-out', request]);
  openssl([
    'x509', '-req', '-in', request, '-CA', caCert, '-CAkey', caKey, '-CAcreateserial',
    '-out', cert, '-days', '825', '-sha256', '-extfile', extensions,
  ]);
  copyFileSync(caCert, join(servicePublic, 'ca.crt'));
  chmodSync(cert, 0o644);
}

ensureCertificateAuthority();
ensureProductIntegrityKey();
for (const service of services) issueCertificate(service);

console.log(`Certificados locales listos en ${credentials}`);
console.log('Clave HMAC local lista (se conserva si ya existe)');
console.log('CA para curl/Postman: credentials/public/ca.crt');
