import process from 'node:process';
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:tls';

// Only the disposable browser container sees this issuer. Never install a
// root in the runner trust store or pass the signing key to the container.
export function createPilotCertificates() {
  const directory = mkdtempSync(join(tmpdir(), 'pilot-tls-'));
  const run = (...args) => execFileSync('openssl', args, { stdio: 'ignore', cwd: directory });
  try {
    run('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
      '-subj', '/CN=Disposable pilot issuer', '-addext', 'basicConstraints=critical,CA:TRUE,pathlen:0',
      '-addext', 'keyUsage=critical,keyCertSign,cRLSign', '-keyout', 'issuer.key', '-out', 'ca.pem');
    run('req', '-new', '-newkey', 'rsa:2048', '-nodes', '-subj', '/CN=127.0.0.1',
      '-keyout', 'key.pem', '-out', 'leaf.csr');
    writeFileSync(join(directory, 'leaf.ext'), [
      'subjectAltName=IP:127.0.0.1', 'basicConstraints=critical,CA:FALSE', 'extendedKeyUsage=serverAuth',
    ].join('\n'));
    run('x509', '-req', '-in', 'leaf.csr', '-CA', 'ca.pem', '-CAkey', 'issuer.key',
      '-CAcreateserial', '-days', '1', '-extfile', 'leaf.ext', '-out', 'leaf.pem');
    rmSync(join(directory, 'issuer.key'));
    return directory;
  } catch (error) {
    rmSync(directory, { recursive: true, force: true });
    throw error;
  }
}

export function browserArguments(web, root, dir, version, args) {
  if (!/^[a-f0-9]{12,64}$/.test(web) || !/^\d+\.\d+\.\d+$/.test(version)) {
    throw new Error('Unexpected test container or Playwright version');
  }
  return ['run', '--rm', '--init', '--network=container:' + web, '--cap-drop=ALL',
    '--user', process.getuid() + ':' + process.getgid(), '--shm-size=1g',
    '-e', 'HOME=/tmp', '-e', 'CI=true', '-e', 'PILOT_BROWSERS=true',
    '-e', 'GITHUB_EVENT_NAME', '-e', 'GITHUB_SHA',
    '-e', 'NODE_EXTRA_CA_CERTS=/etc/ssl/certs/ca-certificates.crt',
    '-v', dir + '/ca.pem:/etc/ssl/certs/ca-certificates.crt:ro',
    '-v', dir + ':/pilot:ro', '-v', root + ':/suite', '-w', '/suite',
    'mcr.microsoft.com/playwright:v' + version + '-noble',
    'node', 'scripts/pilot-browser.mjs', ...args];
}

export async function startPilotTls(port, provided) {
  const directory = provided ?? createPilotCertificates();
  const key = join(directory, 'key.pem');
  const cert = join(directory, 'ca.pem');
  const sockets = new Set();
  let server;
  function close() {
    server?.close();
    for (const socket of sockets) socket.destroy();
    if (!provided) rmSync(directory, { recursive: true, force: true });
  }
  try {
    server = createServer({ key: readFileSync(key), cert: readFileSync(join(directory, 'leaf.pem')) }, client => {
      const upstream = connect(port, '127.0.0.1');
      client.on('error', () => upstream.destroy());
      upstream.on('error', () => client.destroy());
      client.on('close', () => upstream.destroy());
      upstream.on('close', () => client.destroy());
      client.pipe(upstream).pipe(client);
    });
    server.on('connection', socket => {
      sockets.add(socket);
      socket.on('close', () => sockets.delete(socket));
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    return { url: 'https://127.0.0.1:' + server.address().port, cert, close };
  } catch (error) {
    close();
    throw error;
  }
}
