'use strict';

// Windows only. Run a reviewed copy under the owner's profile, never from the backup drive.
const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { spawn, execFileSync } = require('node:child_process');
const { pipeline } = require('node:stream/promises');
const { once } = require('node:events');

const configPath = process.argv[2] || path.join(__dirname, 'backup.local.json');
const config = JSON.parse(fs.readFileSync(configPath, 'utf8').replace(/^\uFEFF/, ''));
const { destination, identity, plink, openssl, session, hostKey } = config;
const certificate = path.join(identity, 'recipient.cert.pem');
const privateKey = path.join(identity, 'recovery.key.pem');

function checkPaths() {
  if (process.platform !== 'win32' || !/^SHA256:[a-zA-Z0-9+/]{43}=?$/.test(hostKey)
      || !/^[\w .-]{1,80}$/.test(session)) throw new Error('Configuração inválida');
  for (const file of [destination, identity, certificate, privateKey, plink, openssl]) {
    if (!path.isAbsolute(file) || path.resolve(file).toLowerCase() !== fs.realpathSync.native(file).toLowerCase()) {
      throw new Error('Caminho não permitido');
    }
  }
  if (path.parse(destination).root.toUpperCase() === path.parse(identity).root.toUpperCase()) {
    throw new Error('A chave e a cópia devem ficar em discos separados');
  }
}

const remote = ['-load', session, '-batch', '-T', '-hostkey', hostKey];
const prefix = 'set -euo pipefail; umask 022; cd /home/ubuntu/projetos/wimifarma-com; cd ../_backups-wimifarma/automatic; ';
const tar = 'tar --format=ustar -cf - -- ';
const childOptions = { windowsHide: true, timeout: 45 * 60 * 1000, stdio: ['ignore', 'pipe', 'ignore'] };

function latest() {
  // The VPS exposes only complete run-* directories after atomic publication.
  const script = [
    'run=$(find . -mindepth 1 -maxdepth 1 -type d -name "run-????????T??????Z" -printf "%f\\n" | LC_ALL=C sort | tail -1)',
    '[[ "$run" =~ ^run-[0-9]{8}T[0-9]{6}Z$ ]]',
    '(cd "$run" && test -s manifest.txt && test -s mysql-all.sql.gz && test "$(find . -maxdepth 1 -type f -name "*.dump" | wc -l)" -eq 14 && test "$(wc -l < SHA256SUMS)" -eq 15 && sha256sum --check --strict SHA256SUMS > /dev/null)',
    'printf "%s " "$run"',
    tar + '"$run" | sha256sum',
  ].join('; ');
  const metadata = execFileSync(plink, [...remote, prefix + script], {
    ...childOptions, timeout: 180000, encoding: 'ascii', maxBuffer: 1024,
  });
  const match = /^(run-(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z) ([a-f0-9]{64})\s+-\s*$/.exec(metadata);
  if (!match) throw new Error('Manifesto inesperado');
  const [, name, year, month, day, hour, minute, second, hash] = match;
  const age = Date.now() - Date.UTC(+year, +month - 1, +day, +hour, +minute, +second);
  if (age < -3600000 || age > 48 * 3600000) throw new Error('Data do backup fora da janela de 48 horas');
  return { name, hash };
}

async function succeeded(child) {
  const [code] = await once(child, 'close');
  if (code !== 0) throw new Error('Falha no processo de cópia ou validação');
}

async function verify(file, hash) {
  // Decryption goes only to a memory hash. A valid CMS alone does not prove origin.
  const reader = spawn(openssl, ['cms', '-decrypt', '-binary', '-inform', 'DER', '-in', file,
    '-recip', certificate, '-inkey', privateKey], childOptions);
  const digest = createHash('sha256');
  await Promise.all([succeeded(reader), pipeline(reader.stdout, digest)]);
  if (digest.digest('hex') !== hash) throw new Error('A cópia não confere com o TAR do VPS');
}

async function replicate() {
  checkPaths();
  const { name, hash } = latest();
  const file = path.join(destination, name + '.tar.cms');
  if (fs.existsSync(file)) {
    if (!fs.lstatSync(file).isFile()) throw new Error('Destino não é um arquivo regular');
    await verify(file, hash);
  } else {
    const part = file + '.' + randomUUID() + '.part';
    const handle = await fs.promises.open(part, 'wx');
    try {
      const source = spawn(plink, [...remote, prefix + tar + name], childOptions);
      const crypto = spawn(openssl, ['cms', '-encrypt', '-binary', '-stream', '-aes-256-gcm', '-outform', 'DER',
        '-recip', certificate, '-keyopt', 'rsa_padding_mode:oaep', '-keyopt', 'rsa_oaep_md:sha256'], {
        ...childOptions, stdio: ['pipe', 'pipe', 'ignore'],
      });
      const streams = [succeeded(source), succeeded(crypto), pipeline(source.stdout, crypto.stdin),
        pipeline(crypto.stdout, fs.createWriteStream(part, { fd: handle.fd, autoClose: false }))];
      try {
        await Promise.all(streams);
      } catch (error) {
        source.kill();
        crypto.kill();
        await Promise.allSettled(streams);
        throw error;
      }
      await handle.sync();
      await handle.close();
      await verify(part, hash);
      // Same-volume NTFS link is atomic, fails if the destination already exists.
      await fs.promises.link(part, file);
    } finally {
      await handle.close();
      await fs.promises.unlink(part);
    }
  }
  console.log(name + ' | 15 dumps | CMS e SHA-256 verificados');
}

replicate().catch(() => {
  console.error('Não foi possível validar a cópia externa. Confira a conexão, o manifesto, a chave e o espaço em disco.');
  process.exitCode = 1;
});
