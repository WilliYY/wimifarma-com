import crypto from 'node:crypto';
import { BlockList, isIP } from 'node:net';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import bcrypt from 'bcryptjs';
import { RedisStore } from 'connect-redis';
import express from 'express';
import session from 'express-session';
import pg from 'pg';
import { createClient } from 'redis';
import { Server } from 'socket.io';
import {
  buildEncomendaRowValues,
  encomendaContextFromValues,
  encomendaTextParts,
  hasEncomendaWord
} from './encomendas.js';
import {
  decorateEncomendaReadItem,
  filterEncomendaReadItems,
  parseEncomendaReadQuery
} from './encomenda-query.js';
import {
  MAX_FALTEIRO_BATCH_ITEMS,
  formatFalteiroBatchConfirmation,
  formatFalteiroConfirmation,
  parseFalteiroCommands,
  sanitizeFalteiroCategories,
} from './falteiro-command.js';
import {
  authorizedCoreUser,
  readinessResult,
  sessionCookieSecureMode,
  sortCellChangesForLocking
} from './runtime-guards.js';
import { withTransaction } from './db-transaction.js';
import { clearProductCellStyles } from './product-cell-style.js';

const { Pool } = pg;

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');
const STATIC_ASSET_CACHE_CONTROL = 'public, max-age=2592000, stale-while-revalidate=86400';
const STATIC_ASSET_MAX_AGE_MS = 1000 * 60 * 60 * 24 * 30;
const STATIC_ASSET_FILE_RE = /\.(?:avif|gif|ico|jpe?g|mp4|png|svg|webp|woff2?)$/i;

const env = process.env;
const BASE_PATH = env.BASE_PATH || '/cotacao';
const PORT = Number(env.PORT || 3000);
const SESSION_SECRET = env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const INTERNAL_TOKEN = String(env.COTACAO_INTERNAL_TOKEN || env.MIAUW_GUARDIAN_TOKEN || '').trim();
const WHATSAPP_INTERNAL_BASE_URL = String(
  env.COTACAO_MIAUW_WHATSAPP_INTERNAL_BASE_URL
  || env.MIAUW_WHATSAPP_INTERNAL_BASE_URL
  || 'http://wimifarma-miauw-whatsapp:3400/miauw/whatsapp'
).trim().replace(/\/+$/g, '');
const WHATSAPP_INTERNAL_TOKEN = String(
  env.COTACAO_MIAUW_WHATSAPP_INTERNAL_TOKEN
  || env.MIAUW_WHATSAPP_INTERNAL_TOKEN
  || env.MIAUW_GUARDIAN_TOKEN
  || INTERNAL_TOKEN
  || ''
).trim();
const ENCOMENDA_REMINDER_ENABLED = String(env.COTACAO_ENCOMENDA_LEGACY_REMINDER_ENABLED || 'false').toLowerCase() === 'true';
const ENCOMENDA_REMINDER_RECIPIENTS = String(env.COTACAO_ENCOMENDA_REMINDER_RECIPIENTS || '').trim();
const ENCOMENDA_REMINDER_WORKER_INTERVAL_MS = Math.max(
  15000,
  Math.min(300000, Number.parseInt(env.COTACAO_ENCOMENDA_REMINDER_WORKER_INTERVAL_MS || '60000', 10) || 60000)
);
const ENCOMENDA_REMINDER_RETRY_DELAY_MINUTES = Math.max(
  1,
  Math.min(60, Number.parseInt(env.COTACAO_ENCOMENDA_REMINDER_RETRY_DELAY_MINUTES || '5', 10) || 5)
);
const ENCOMENDA_REMINDER_TRANSPORT_RETRY_DELAY_MINUTES = Math.max(
  ENCOMENDA_REMINDER_RETRY_DELAY_MINUTES,
  Math.min(180, Number.parseInt(env.COTACAO_ENCOMENDA_REMINDER_TRANSPORT_RETRY_DELAY_MINUTES || '15', 10) || 15)
);
const ENCOMENDA_REMINDER_MAX_ATTEMPTS = Math.max(
  1,
  Math.min(10, Number.parseInt(env.COTACAO_ENCOMENDA_REMINDER_MAX_ATTEMPTS || '3', 10) || 3)
);
const ENCOMENDA_REMINDER_WHATSAPP_TIMEOUT_MS = Math.max(
  5000,
  Math.min(60000, Number.parseInt(env.COTACAO_ENCOMENDA_REMINDER_WHATSAPP_TIMEOUT_MS || '25000', 10) || 25000)
);
const encomendaReminderWorkerState = {
  lastRunAt: null,
  lastFinishedAt: null,
  lastErrorAt: null,
  lastErrorSummary: '',
  lastProcessedCount: 0
};
const HOME_SSO_INTERNAL_URL = String(env.WIMIFARMA_HOME_SSO_INTERNAL_URL || 'http://wimifarma-com-web/home-sso.php').trim();
const HOME_SSO_TIMEOUT_MS = Math.max(300, Math.min(5000, Number.parseInt(env.WIMIFARMA_HOME_SSO_TIMEOUT_MS || '1200', 10) || 1200));
const INTERNAL_CLIENT_ID = 'miauby-internal';
const DEFAULT_QUOTE_NAME = 'Cotacao atual';
const BACKUP_DIR = env.COTACAO_BACKUP_DIR || path.join(rootDir, 'backups');
const GOOGLE_SHEETS_SPREADSHEET_ID = env.GOOGLE_SHEETS_SPREADSHEET_ID || '';
const GOOGLE_SHEETS_RANGE = env.GOOGLE_SHEETS_RANGE || 'Cotacao!A1:Z500';
const GOOGLE_SHEETS_SERVICE_ACCOUNT_JSON = env.GOOGLE_SHEETS_SERVICE_ACCOUNT_JSON || '';
const GOOGLE_SHEETS_SERVICE_ACCOUNT_FILE = env.GOOGLE_SHEETS_SERVICE_ACCOUNT_FILE || '';
const CORE_AUTH_TIMEOUT_MS = Math.max(
  500,
  Math.min(
    10000,
    Number.parseInt(env.COTACAO_CORE_AUTH_TIMEOUT_MS || '1500', 10) || 1500
  )
);
const PAINT_SWATCHES = [
  ['Vermelho escuro', '#7f1d1d'], ['Vermelho forte', '#b91c1c'], ['Vermelho', '#ef4444'], ['Vermelho medio', '#f87171'], ['Vermelho claro', '#fca5a5'], ['Vermelho pastel', '#fecaca'], ['Vermelho suave', '#fee2e2'],
  ['Marrom escuro', '#451a03'], ['Marrom forte', '#78350f'], ['Marrom', '#92400e'], ['Marrom medio', '#b45309'], ['Marrom claro', '#fdba74'], ['Marrom pastel', '#fed7aa'], ['Marrom suave', '#ffedd5'],
  ['Amarelo escuro', '#713f12'], ['Amarelo forte', '#ca8a04'], ['Amarelo', '#eab308'], ['Amarelo medio', '#fde047'], ['Amarelo claro', '#fef08a'], ['Amarelo pastel', '#fef3c7'], ['Amarelo suave', '#fef9c3'],
  ['Verde escuro', '#14532d'], ['Verde forte', '#15803d'], ['Verde', '#22c55e'], ['Verde medio', '#86efac'], ['Verde claro', '#bbf7d0'], ['Verde pastel', '#d1fae5'], ['Verde suave', '#dcfce7'],
  ['Ciano escuro', '#164e63'], ['Ciano forte', '#0891b2'], ['Ciano', '#06b6d4'], ['Ciano medio', '#67e8f9'], ['Ciano claro', '#a5f3fc'], ['Ciano pastel', '#bae6fd'], ['Ciano suave', '#cffafe'],
  ['Azul escuro', '#1e3a8a'], ['Azul forte', '#1d4ed8'], ['Azul', '#3b82f6'], ['Azul medio', '#93c5fd'], ['Azul claro', '#bfdbfe'], ['Azul pastel', '#dbeafe'], ['Azul suave', '#eff6ff'],
  ['Roxo escuro', '#581c87'], ['Roxo forte', '#7e22ce'], ['Roxo', '#a855f7'], ['Roxo medio', '#c084fc'], ['Roxo claro', '#ddd6fe'], ['Roxo pastel', '#ede9fe'], ['Roxo suave', '#f5f3ff'],
  ['Rosa escuro', '#831843'], ['Rosa forte', '#be185d'], ['Rosa', '#ec4899'], ['Rosa medio', '#f9a8d4'], ['Rosa claro', '#fbcfe8'], ['Rosa pastel', '#fce7f3'], ['Rosa suave', '#fdf2f8'],
  ['Cinza escuro', '#0f172a'], ['Cinza forte', '#334155'], ['Cinza', '#64748b'], ['Cinza medio', '#94a3b8'], ['Cinza claro', '#cbd5e1'], ['Cinza pastel', '#e2e8f0'], ['Cinza suave', '#f1f5f9']
];

const PERFORMANCE_INDEXES = [
  {
    name: 'cotacao_v2_events_quote_id_idx',
    table: 'cotacao_v2_events',
    purpose: 'eventos incrementais por cotacao e cursor'
  },
  {
    name: 'cotacao_v2_quotes_status_created_idx',
    table: 'cotacao_v2_quotes',
    purpose: 'cotacao ativa por status e data'
  },
  {
    name: 'cotacao_v2_columns_visible_quote_position_idx',
    table: 'cotacao_v2_columns',
    purpose: 'colunas visiveis do snapshot em ordem'
  },
  {
    name: 'cotacao_v2_rows_active_quote_position_idx',
    table: 'cotacao_v2_rows',
    purpose: 'linhas ativas do snapshot em ordem'
  },
  {
    name: 'cotacao_v2_rules_quote_priority_idx',
    table: 'cotacao_v2_rules',
    purpose: 'regras condicionais em ordem de prioridade'
  },
  {
    name: 'cotacao_v2_styles_quote_updated_idx',
    table: 'cotacao_v2_styles',
    purpose: 'estilos manuais em ordem de atualizacao'
  }
];

const PERFORMANCE_INDEX_STATEMENTS = [
  `CREATE INDEX IF NOT EXISTS cotacao_v2_quotes_status_created_idx
   ON cotacao_v2_quotes (status, created_at, id)`,
  `CREATE INDEX IF NOT EXISTS cotacao_v2_columns_visible_quote_position_idx
   ON cotacao_v2_columns (quote_id, position, label, key)
   WHERE COALESCE((options->>'hidden')::boolean, false) = false`,
  `CREATE INDEX IF NOT EXISTS cotacao_v2_rows_active_quote_position_idx
   ON cotacao_v2_rows (quote_id, position, id)
   WHERE deleted_at IS NULL`,
  `CREATE INDEX IF NOT EXISTS cotacao_v2_rules_quote_priority_idx
   ON cotacao_v2_rules (quote_id, priority, created_at, id)`,
  `CREATE INDEX IF NOT EXISTS cotacao_v2_styles_quote_updated_idx
   ON cotacao_v2_styles (quote_id, updated_at, id)`
];
const DELTA_EVENT_LIMIT = Math.max(20, Math.min(1000, Number.parseInt(env.COTACAO_DELTA_EVENT_LIMIT || '250', 10) || 250));
const SNAPSHOT_EVENT_TYPES = new Set([
  'google_sheets_imported',
  'backup_restored'
]);

const app = express();
const server = http.createServer(app);
const redis = createClient({ url: env.REDIS_URL || 'redis://127.0.0.1:6379' });
const pgPool = new Pool({
  host: env.POSTGRES_HOST || '127.0.0.1',
  port: Number(env.POSTGRES_PORT || 5432),
  database: env.POSTGRES_DB || 'wimifarma_cotacao',
  user: env.POSTGRES_USER || 'wimifarma_cotacao',
  password: env.POSTGRES_PASSWORD || '',
  max: 12
});
const corePgPool = new Pool({
  host: env.CORE_POSTGRES_HOST || '127.0.0.1',
  port: Number(env.CORE_POSTGRES_PORT || 5432),
  database: env.CORE_POSTGRES_DB || 'wimifarma_core',
  user: env.CORE_POSTGRES_USER || 'wimifarma_core',
  password: env.CORE_POSTGRES_PASSWORD || '',
  max: 4,
  connectionTimeoutMillis: CORE_AUTH_TIMEOUT_MS,
  statement_timeout: CORE_AUTH_TIMEOUT_MS,
  query_timeout: CORE_AUTH_TIMEOUT_MS
});

redis.on('error', (error) => {
  console.error('[cotacao] redis error', error);
});

const sessionMiddleware = session({
  name: 'WFCOTACAOV2',
  secret: SESSION_SECRET,
  store: new RedisStore({ client: redis, prefix: 'cotacao:sess:' }),
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    sameSite: 'lax',
    secure: sessionCookieSecureMode(env.NODE_ENV, env.COTACAO_SESSION_COOKIE_SECURE),
    maxAge: 1000 * 60 * 60 * 10
  }
});


const io = new Server(server, {
  path: `${BASE_PATH}/socket.io`,
  serveClient: true,
  transports: ['websocket', 'polling']
});

app.disable('x-powered-by');
app.set('trust proxy', true);
app.set('etag', false);
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(self), geolocation=()');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; img-src 'self' data:; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; connect-src 'self' ws: wss:; media-src 'self' blob: data:; object-src 'none'; base-uri 'self'; frame-ancestors 'self'; form-action 'self';"
  );
  if (req.path === BASE_PATH || [`${BASE_PATH}/`, `${BASE_PATH}/index.php`, `${BASE_PATH}/login`, `${BASE_PATH}/login.php`].includes(req.path) ||
      req.path === `${BASE_PATH}/api` || req.path.startsWith(`${BASE_PATH}/api/`)) {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    res.setHeader('Surrogate-Control', 'no-store');
  }
  next();
});
app.use(express.urlencoded({ extended: false }));
app.use(express.json({ limit: '2mb' }));
app.use(sessionMiddleware);
app.use(BASE_PATH, express.static(path.join(rootDir, 'public'), {
  index: false,
  maxAge: 0,
  setHeaders(res, filePath) {
    if (/\.(?:css|js)$/i.test(filePath)) {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
      return;
    }
    if (STATIC_ASSET_FILE_RE.test(filePath)) {
      res.removeHeader('Pragma');
      res.setHeader('Cache-Control', STATIC_ASSET_CACHE_CONTROL);
      res.setHeader('Expires', new Date(Date.now() + STATIC_ASSET_MAX_AGE_MS).toUTCString());
      return;
    }
    res.setHeader('Cache-Control', 'public, max-age=3600');
  }
}));

io.engine.use(sessionMiddleware);
io.use((socket, next) => {
  Promise.resolve(authorizedSocketUser(socket))
    .then((user) => {
      if (!user) return next(new Error('unauthorized'));
      socket.user = user;
      return next();
    })
    .catch(() => next(new Error('unauthorized')));
});

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function withRetry(label, task) {
  let lastError;
  for (let attempt = 1; attempt <= 40; attempt += 1) {
    try {
      return await task();
    } catch (error) {
      lastError = error;
      console.warn(`[cotacao] waiting for ${label} (${attempt}/40): ${error.message}`);
      await sleep(1000);
    }
  }
  throw lastError;
}

function ensureCsrf(req) {
  if (!req.session.csrfToken) {
    req.session.csrfToken = crypto.randomBytes(24).toString('hex');
  }
  return req.session.csrfToken;
}

function verifyCsrf(req, res, next) {
  const expected = req.session.csrfToken;
  const received = req.get('x-csrf-token') || req.body?.csrf_token;
  if (!expected || !received || expected !== received) {
    return res.status(403).json({ ok: false, error: 'Sessao expirada. Recarregue a pagina.' });
  }
  return next();
}

function loginRateIdentities(req, username) {
  const normalized = String(username).trim().toLowerCase();
  const identity = /^[a-z0-9._@-]{1,80}$/.test(normalized) ? normalized : '-';
  const hash = (value) => crypto.createHash('sha256').update(value).digest('hex');
  const normalizeIp = (value) => {
    const candidate = String(value || '').trim();
    if (!isIP(candidate) || candidate.includes('%'))
      return 'unknown';
    if (isIP(candidate) === 6) {
      const mapped = new URL('http://[' + candidate + ']/').hostname.match(/^\[::ffff:([a-f0-9]+):([a-f0-9]+)\]$/i);
      if (mapped) {
        const high = Number.parseInt(mapped[1], 16);
        const low = Number.parseInt(mapped[2], 16);
        return [high >> 8, high & 255, low >> 8, low & 255].join('.');
      }
    }
    return candidate;
  };
  const trusted = new BlockList();
  for (const [address, prefix] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['127.0.0.0', 8], ['169.254.0.0', 16],
    ['172.16.0.0', 12], ['192.168.0.0', 16], ['240.0.0.0', 4]])
    trusted.addSubnet(address, prefix, 'ipv4');
  for (const [address, prefix] of [['::', 128], ['::1', 128], ['100::', 64], ['fc00::', 7], ['fe80::', 10]]) {
    trusted.addSubnet(address, prefix, 'ipv6');
  }
  const remote = normalizeIp(req.socket.remoteAddress);
  let clientIp = remote;
  if (remote !== 'unknown' && trusted.check(remote, isIP(remote) === 4 ? 'ipv4' : 'ipv6')) {
    const realIp = normalizeIp(req.get('x-real-ip'));
    const forwarded = String(req.get('x-forwarded-for') || '').split(',').reverse().map(normalizeIp);
    clientIp = realIp !== 'unknown' ? realIp : forwarded.find(value => value !== 'unknown') || remote;
  }
  const ipHash = hash(clientIp);
  // Share identities with the Home: changing cookies or login endpoints cannot reset limits.
  return [
    { key: hash('home|pair|' + ipHash + '|' + identity), username: identity, ipHash, limit: 5 },
    { key: hash('home|user|' + identity), username: identity, ipHash: null, limit: 10 },
    { key: hash('home|ip|' + ipHash), username: null, ipHash, limit: 30 },
  ];
}
async function loginWaitSeconds(req, username) {
  const identities = loginRateIdentities(req, username);
  const result = await corePgPool.query('SELECT blocked_until FROM core_login_rate_limits WHERE rate_key = ANY($1::text[]) AND blocked_until > NOW()', [identities.map(identity => identity.key)]);
  const databaseWait = result.rows.reduce((wait, row) => Math.max(wait, Math.ceil((new Date(row.blocked_until).getTime() - Date.now()) / 1000)), 0);
  const sessionWait = Math.max(0, Math.ceil((Number(req.session.loginBlockedUntil || 0) - Date.now()) / 1000));
  return Math.max(databaseWait, sessionWait);
}
async function registerLoginFailure(req, username) {
  for (const identity of loginRateIdentities(req, username)) {
    await corePgPool.query(`INSERT INTO core_login_rate_limits
    (rate_key, username_normalized, ip_hash, attempts_count, window_started_at, blocked_until, updated_at)
   VALUES ($1, $2, $3, 1, NOW(), NULL, NOW())
   ON CONFLICT (rate_key) DO UPDATE SET
    attempts_count = CASE WHEN core_login_rate_limits.updated_at < NOW() - INTERVAL '15 minutes'
     THEN 1 ELSE core_login_rate_limits.attempts_count + 1 END,
    window_started_at = CASE WHEN core_login_rate_limits.updated_at < NOW() - INTERVAL '15 minutes'
     THEN NOW() ELSE core_login_rate_limits.window_started_at END,
    blocked_until = CASE
     WHEN (CASE WHEN core_login_rate_limits.updated_at < NOW() - INTERVAL '15 minutes'
      THEN 1 ELSE core_login_rate_limits.attempts_count + 1 END) >= $4 THEN NOW() + INTERVAL '10 minutes'
     WHEN core_login_rate_limits.updated_at < NOW() - INTERVAL '15 minutes' THEN NULL
     ELSE core_login_rate_limits.blocked_until END,
    updated_at = NOW()`, [identity.key, identity.username, identity.ipHash, identity.limit]);
  }
  const now = Date.now();
  const attempts = (Array.isArray(req.session.loginAttempts) ? req.session.loginAttempts : [])
    .filter((timestamp) => Number.isFinite(timestamp) && now - timestamp <= 15 * 60 * 1000);
  attempts.push(now);
  req.session.loginAttempts = attempts;
  if (attempts.length >= 5)
    req.session.loginBlockedUntil = now + 10 * 60 * 1000;
}
async function clearLoginFailures(req, username) {
  await corePgPool.query('DELETE FROM core_login_rate_limits WHERE rate_key = ANY($1::text[])', [loginRateIdentities(req, username).slice(0, 2).map(identity => identity.key)]);
  delete req.session.loginAttempts;
  delete req.session.loginBlockedUntil;
}

function requireAuth(req, res, next) {
  Promise.resolve(ensureSessionUser(req))
    .then((user) => {
      if (!user) {
        return res.redirect('/');
      }
      req.session.user = user;
      return next();
    })
    .catch(next);
}

function requireApiAuth(req, res, next) {
  Promise.resolve(ensureSessionUser(req))
    .then((user) => {
      if (!user) {
        return res.status(401).json({ ok: false, error: 'Login necessario.' });
      }
      req.session.user = user;
      return next();
    })
    .catch(next);
}

function hasStrongCotacaoPermission(user) {
  const username = normalizeUsername(user?.username);
  const role = normalizeUsername(user?.role);
  return username === 'adm' || role === 'admin' || role === 'gerente';
}

function requireStrongCotacaoPermission(req, res, next) {
  if (!hasStrongCotacaoPermission(req.session?.user)) {
    return res.status(403).json({
      ok: false,
      error: 'Apenas adm, admin ou gerente podem importar ou restaurar a Cotacao.'
    });
  }
  return next();
}

function safeTokenEquals(received, expected) {
  const left = String(received || '').trim();
  const right = String(expected || '').trim();
  if (!left || !right) return false;
  const leftHash = crypto.createHash('sha256').update(left).digest();
  const rightHash = crypto.createHash('sha256').update(right).digest();
  return crypto.timingSafeEqual(leftHash, rightHash);
}

function requireInternalToken(req, res, next) {
  if (!INTERNAL_TOKEN) {
    return res.status(404).json({ ok: false, error: 'Endpoint interno indisponivel.' });
  }
  const received = req.get('x-miauw-internal-token') || req.get('x-internal-token');
  if (!safeTokenEquals(received, INTERNAL_TOKEN)) {
    return res.status(403).json({ ok: false, error: 'Token interno invalido.' });
  }
  return next();
}

function normalizeInternalText(value, maxLength = 180) {
  return String(value || '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength);
}

function normalizeInternalMultilineText(value, maxLength = 1600) {
  return String(value || '')
    .replace(/\r\n?/g, '\n')
    .replace(/[<>]/g, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .trim()
    .slice(0, maxLength);
}

function encomendaReminderFailurePolicy(error, { recipients = null } = {}) {
  const summary = normalizeInternalText(error instanceof Error ? error.message : String(error || ''), 255)
    || 'Falha ao enviar lembrete de encomenda.';
  const search = normalizeInternalSearch(summary);
  const noRecipient = search.includes('no cotacao recipient')
    || search.includes('no recipient')
    || search.includes('sem destinatario')
    || search.includes('nenhum whatsapp com card cotacao')
    || search.includes('nenhum contato');
  if (noRecipient) {
    return {
      action: 'final',
      summary,
      reason: 'no_recipient',
      retryMinutes: 0
    };
  }
  if (search.includes('automation disabled') || search.includes('automacao desativada')) {
    return {
      action: 'final',
      summary,
      reason: 'automation_disabled',
      retryMinutes: 0
    };
  }
  const transportOrConfig = search.includes('whatsapp transport unavailable')
    || search.includes('provider paused')
    || search.includes('token not configured')
    || search.includes('base url not configured')
    || search.includes('internal token not configured')
    || search.includes('internal base url not configured')
    || search.includes('whatsapp http')
    || search.includes('fetch failed')
    || search.includes('abort');
  if (!transportOrConfig && recipients === 0) {
    return {
      action: 'final',
      summary,
      reason: 'no_recipient',
      retryMinutes: 0
    };
  }
  return {
    action: 'retry',
    summary,
    reason: transportOrConfig ? 'transport_or_config' : 'temporary_failure',
    retryMinutes: transportOrConfig
      ? ENCOMENDA_REMINDER_TRANSPORT_RETRY_DELAY_MINUTES
      : ENCOMENDA_REMINDER_RETRY_DELAY_MINUTES
  };
}

function normalizeInternalSearch(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizePhone(value) {
  return String(value ?? '').replace(/\D+/g, '');
}

function maskPhone(phone) {
  const digits = normalizePhone(phone);
  if (digits.length <= 4) return '****';
  return `***${digits.slice(-4)}`;
}

function phoneListItems(value) {
  const items = [];
  for (const raw of String(value || '').split(/[,\n;]+/g)) {
    const item = raw.trim();
    if (!item) continue;
    const compact = normalizePhone(item);
    const whitespaceParts = item.split(/\s+/g).filter((part) => normalizePhone(part).length >= 8);
    if (whitespaceParts.length > 1 && compact.length > 14) {
      items.push(...whitespaceParts);
    } else {
      items.push(item);
    }
  }
  return items;
}

function configuredEncomendaRecipientPhones() {
  const seen = new Set();
  const phones = [];
  for (const item of phoneListItems(ENCOMENDA_REMINDER_RECIPIENTS)) {
    const digits = normalizePhone(item);
    if (digits.length < 8 || seen.has(digits)) continue;
    seen.add(digits);
    phones.push(item);
  }
  return phones;
}

function configuredEncomendaRecipientsForStorage() {
  const phones = configuredEncomendaRecipientPhones();
  if (phones.length) {
    return phones.map((phone) => ({
      type: 'env',
      mask: maskPhone(phone)
    }));
  }
  return [{
    type: 'module',
    module_key: 'cotacao',
    label: 'Contatos com card Cotacao no Miauby Whats'
  }];
}

function hasUrgenteWord(value) {
  return /\burgentes?\b/.test(normalizeInternalSearch(value));
}

function encomendaCreatedAtForItem(row) {
  if (row.detected_at) {
    return {
      value: row.detected_at,
      source: 'reminder_detected_at',
      exact: true
    };
  }
  if (row.updated_at) {
    return {
      value: row.updated_at,
      source: 'row_updated_at_fallback',
      exact: false
    };
  }
  if (row.created_at) {
    return {
      value: row.created_at,
      source: 'row_created_at_fallback',
      exact: false
    };
  }
  return {
    value: null,
    source: 'unavailable',
    exact: false
  };
}

function saoPauloDateParts(value = new Date()) {
  const date = value instanceof Date ? value : new Date(value);
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(date);
  const get = (type) => Number(parts.find((part) => part.type === type)?.value || 0);
  return { year: get('year'), month: get('month'), day: get('day') };
}

function nextEncomendaReminderAt(value = new Date()) {
  const parts = saoPauloDateParts(value);
  return new Date(Date.UTC(parts.year, parts.month - 1, parts.day + 1, 19, 0, 0));
}

function saoPauloStartOfDay(value = new Date()) {
  const parts = saoPauloDateParts(value);
  return Date.UTC(parts.year, parts.month - 1, parts.day, 3, 0, 0);
}

function encomendaAgeDays(createdAt, now = new Date()) {
  const diff = saoPauloStartOfDay(now) - saoPauloStartOfDay(createdAt);
  return Math.max(0, Math.floor(diff / (24 * 60 * 60 * 1000)));
}

function formatBrDateTime(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });
}

function encomendaReminderMessage(row) {
  const createdAt = row.detected_at || row.created_at || new Date();
  const now = new Date();
  const ageDays = encomendaAgeDays(createdAt, now);
  const ageLabel = ageDays === 0
    ? 'criada hoje'
    : ageDays === 1
      ? 'criada ha 1 dia'
      : `criada ha ${ageDays} dias`;
  const lines = [
    'Miauby lembrete de encomenda',
    'Encomenda chegou?',
    row.produto ? `Produto: ${row.produto}` : '',
    row.quantidade ? `Quantidade: ${row.quantidade}` : '',
    `Criada: ${formatBrDateTime(createdAt)} (${ageLabel})`,
    `Hoje: ${formatBrDateTime(now)}`,
    ageDays >= 2 ? 'Da mais atencao, ja passou de 2 dias.' : '',
    !row.produto && row.original_text ? `Texto: ${row.original_text}` : ''
  ];
  return safeMessageText(lines.filter(Boolean).join('\n'), 1200);
}

function safeMessageText(value, maxLength = 1200) {
  return String(value || '')
    .replace(/[<>]/g, '')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, maxLength);
}

function normalizeHash(hash) {
  return String(hash || '').replace(/^\$2y\$/, '$2a$');
}

function normalizeUsername(value) {
  return String(value || '').replace(/\s+/g, ' ').trim().toLowerCase();
}

function maskUsername(value) {
  const username = normalizeUsername(value);
  if (!username) return '';
  if (username.length <= 2) return `${username[0] || '*'}*`;
  return `${username.slice(0, 2)}***${username.slice(-1)}`;
}

function e(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

function renderPaintSwatches() {
  return PAINT_SWATCHES
    .map(([name, color]) => `<button type="button" class="paint-swatch" data-color="${e(color)}" style="--swatch:${e(color)}" title="${e(name)}"></button>`)
    .join('');
}

function normalizeRuleOperator(value) {
  const operator = String(value || 'contains');
  return ['contains', 'equals', 'starts'].includes(operator) ? operator : 'contains';
}

function normalizeHexColor(value, fallback = '#fff7ed') {
  const color = String(value || '').trim();
  return /^#[0-9a-fA-F]{6}$/.test(color) ? color : fallback;
}

function normalizeBoolean(value) {
  return value === true || value === 1 || value === '1' || value === 'true' || value === 'on';
}

function userPublic(user) {
  return {
    id: user.id,
    username: user.username,
    role: user.role || 'user'
  };
}

function asyncRoute(handler) {
  return (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
}

async function authenticate(username, password) {
  try {
    return await authenticateCore(username, password);
  } catch (error) {
    console.warn('[cotacao] core auth failed', {
      username: maskUsername(username),
      error: error.message
    });
    return null;
  }
}

async function authenticateCore(username, password) {
  const result = await corePgPool.query(
    `SELECT id::text, username, password_hash, role, active
       FROM core_users
      WHERE username_normalized = $1 AND active = true
      LIMIT 1`,
    [normalizeUsername(username)]
  );
  const user = result.rows[0];
  if (!user || !user.password_hash) {
    return null;
  }
  const ok = await bcrypt.compare(password, normalizeHash(user.password_hash));
  return ok ? userPublic({ ...user, id: Number(user.id) }) : null;
}

function hasHomeSsoCookie(req) {
  return /(?:^|;\s*)WFHOME_SSO=/.test(String(req.get?.('cookie') || req.headers?.cookie || ''));
}

async function homeSsoUsername(req) {
  const cookie = String(req.get?.('cookie') || req.headers?.cookie || '');
  if (!hasHomeSsoCookie(req)) return null;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), HOME_SSO_TIMEOUT_MS);
  try {
    if (!HOME_SSO_INTERNAL_URL) throw new Error('Home SSO unavailable');
    const response = await fetch(HOME_SSO_INTERNAL_URL, { headers: { cookie }, signal: controller.signal });
    if (response.status === 401 || response.status === 403) return null;
    if (!response.ok) throw new Error('Home SSO unavailable');
    const data = await response.json();
    const username = typeof data?.username === 'string' ? normalizeUsername(data.username) : '';
    if (data?.ok !== true || !username) throw new Error('Invalid Home SSO response');
    return username;
  } catch {
    throw Object.assign(new Error('Autenticacao temporariamente indisponivel. Tente novamente.'), {
      statusCode: 503,
      code: 'HOME_SSO_UNAVAILABLE'
    });
  } finally {
    clearTimeout(timeout);
  }
}

async function userByHomeSso(req) {
  const username = await homeSsoUsername(req);
  if (!username) return null;
  const result = await corePgPool.query(
    `SELECT id::text, username, role, active
       FROM core_users
      WHERE username_normalized = $1 AND active = true
      LIMIT 1`,
    [username]
  );
  const user = result.rows[0];
  return user ? userPublic({ ...user, id: Number(user.id) }) : null;
}

async function authorizedCoreSessionUser(user, moduleKey) {
  const userId = Number.parseInt(String(user?.id || ''), 10);
  if (!Number.isSafeInteger(userId) || userId <= 0) return null;
  const result = await corePgPool.query(
    `SELECT user_data.id::text,
            user_data.username,
            user_data.role,
            user_data.active,
            COUNT(permission.id)::text AS permission_count,
            COALESCE(BOOL_OR(permission.module_key = $2 AND permission.can_access = TRUE), FALSE) AS can_access
       FROM core_users user_data
       LEFT JOIN core_user_module_permissions permission
         ON permission.user_id = user_data.id
      WHERE user_data.id = $1
      GROUP BY user_data.id, user_data.username, user_data.role, user_data.active
      LIMIT 1`,
    [userId, moduleKey]
  );
  return authorizedCoreUser(result.rows[0]);
}

function regenerateWithUser(req, user) {
  const returnTo = req.session.returnTo;
  return new Promise((resolve, reject) => {
    req.session.regenerate((error) => {
      if (error) {
        reject(error);
        return;
      }
      req.session.user = user;
      req.session.authenticationSource = 'home';
      req.session.csrfToken = crypto.randomBytes(24).toString('hex');
      if (returnTo) req.session.returnTo = returnTo;
      resolve();
    });
  });
}

async function ensureSessionUser(req, { allowIdentityChange = true } = {}) {
  if (!req.session) return null;
  const homeUser = await userByHomeSso(req);
  let user = null;
  if (hasHomeSsoCookie(req)) {
    if (homeUser) {
      if (!req.session.user || req.session.user.id !== homeUser.id) {
        if (!allowIdentityChange) return null;
        await regenerateWithUser(req, homeUser);
      }
      req.session.authenticationSource = 'home';
      user = homeUser;
    }
  } else if (req.session.authenticationSource === 'direct') {
    user = req.session.user || null;
  }
  const authorizedUser = user ? await authorizedCoreSessionUser(user, 'cotacao') : null;
  if (!authorizedUser) {
    delete req.session.user;
    delete req.session.csrfToken;
    delete req.session.authenticationSource;
    return null;
  }
  req.session.user = authorizedUser;
  return authorizedUser;
}

async function authorizedSocketUser(socket) {
  const req = socket.request;
  if (!req.session) return null;
  await new Promise((resolve, reject) => {
    req.session.reload((error) => error ? reject(error) : resolve());
  });
  const user = await ensureSessionUser(req, { allowIdentityChange: false });
  if (socket.user && user?.id !== socket.user.id) return null;
  return user;
}

async function coreAuthHealth() {
  const state = {
    provider: 'core',
    mysqlDependency: false,
    mysqlFallbackEnabled: false
  };
  const startedAt = Date.now();
  try {
    const result = await corePgPool.query('SELECT EXISTS (SELECT 1 FROM core_users LIMIT 1) AS has_users');
    return {
      ...state,
      coreReachable: true,
      usersSynced: Boolean(result.rows[0]?.has_users),
      coreLatencyMs: Date.now() - startedAt
    };
  } catch (error) {
    return {
      ...state,
      coreReachable: false,
      coreStatus: 'unreachable',
      coreLatencyMs: Date.now() - startedAt
    };
  }
}

async function ensureSchema() {
  await pgPool.query('CREATE EXTENSION IF NOT EXISTS pgcrypto');
  await pgPool.query(`
    CREATE TABLE IF NOT EXISTS cotacao_v2_quotes (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      name text NOT NULL,
      status text NOT NULL DEFAULT 'active',
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  await pgPool.query(`
    CREATE TABLE IF NOT EXISTS cotacao_v2_columns (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      quote_id uuid NOT NULL REFERENCES cotacao_v2_quotes(id) ON DELETE CASCADE,
      key text NOT NULL,
      label text NOT NULL,
      type text NOT NULL DEFAULT 'text',
      position integer NOT NULL DEFAULT 0,
      width integer NOT NULL DEFAULT 160,
      locked boolean NOT NULL DEFAULT false,
      options jsonb NOT NULL DEFAULT '{}'::jsonb,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  await pgPool.query(`
    CREATE UNIQUE INDEX IF NOT EXISTS cotacao_v2_columns_quote_key_idx
    ON cotacao_v2_columns (quote_id, key)
  `);
  await pgPool.query(`
    CREATE TABLE IF NOT EXISTS cotacao_v2_rows (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      quote_id uuid NOT NULL REFERENCES cotacao_v2_quotes(id) ON DELETE CASCADE,
      position integer NOT NULL DEFAULT 0,
      values jsonb NOT NULL DEFAULT '{}'::jsonb,
      meta jsonb NOT NULL DEFAULT '{}'::jsonb,
      version bigint NOT NULL DEFAULT 1,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  await pgPool.query(`
    CREATE INDEX IF NOT EXISTS cotacao_v2_rows_quote_position_idx
    ON cotacao_v2_rows (quote_id, position, id)
  `);
  await pgPool.query('ALTER TABLE cotacao_v2_rows ADD COLUMN IF NOT EXISTS deleted_at timestamptz NULL');
  await pgPool.query(`
    CREATE TABLE IF NOT EXISTS cotacao_v2_events (
      id bigserial PRIMARY KEY,
      quote_id uuid NOT NULL REFERENCES cotacao_v2_quotes(id) ON DELETE CASCADE,
      type text NOT NULL,
      row_id uuid NULL,
      column_key text NULL,
      payload jsonb NOT NULL DEFAULT '{}'::jsonb,
      user_id integer NULL,
      username text NULL,
      client_id text NULL,
      created_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  await pgPool.query(`
    CREATE INDEX IF NOT EXISTS cotacao_v2_events_quote_id_idx
    ON cotacao_v2_events (quote_id, id)
  `);
  await pgPool.query(`
    CREATE TABLE IF NOT EXISTS cotacao_v2_miauby_falteiro_commands (
      id bigserial PRIMARY KEY,
      source text NOT NULL,
      request_id text NOT NULL,
      quote_id uuid NOT NULL REFERENCES cotacao_v2_quotes(id) ON DELETE CASCADE,
      row_id uuid NULL REFERENCES cotacao_v2_rows(id) ON DELETE SET NULL,
      event_id bigint NULL,
      raw_message text NOT NULL,
      trigger_word text NOT NULL,
      product text NOT NULL,
      category text NULL,
      actor_user_id integer NULL,
      actor_username text NULL,
      item_index integer NOT NULL DEFAULT 0,
      created_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  await pgPool.query('ALTER TABLE cotacao_v2_miauby_falteiro_commands ADD COLUMN IF NOT EXISTS item_index integer NOT NULL DEFAULT 0');
  await pgPool.query('ALTER TABLE cotacao_v2_miauby_falteiro_commands DROP CONSTRAINT IF EXISTS cotacao_v2_miauby_falteiro_commands_source_request_id_key');
  await pgPool.query(`
    CREATE UNIQUE INDEX IF NOT EXISTS cotacao_v2_miauby_falteiro_request_item_uidx
    ON cotacao_v2_miauby_falteiro_commands (source, request_id, item_index)
  `);
  await pgPool.query(`
    CREATE INDEX IF NOT EXISTS cotacao_v2_miauby_falteiro_quote_created_idx
    ON cotacao_v2_miauby_falteiro_commands (quote_id, created_at DESC, id DESC)
  `);
  await pgPool.query(`
    CREATE TABLE IF NOT EXISTS cotacao_v2_miauby_encomenda_commands (
      id bigserial PRIMARY KEY,
      source text NOT NULL,
      request_id text NOT NULL,
      quote_id uuid NOT NULL REFERENCES cotacao_v2_quotes(id) ON DELETE CASCADE,
      row_id uuid NULL REFERENCES cotacao_v2_rows(id) ON DELETE SET NULL,
      event_id bigint NULL,
      product text NOT NULL,
      customer_name text NULL,
      phone text NULL,
      category text NOT NULL,
      note text NULL,
      actor_user_id integer NOT NULL,
      actor_username text NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      UNIQUE (source, request_id)
    )
  `);
  await pgPool.query(`
    CREATE INDEX IF NOT EXISTS cotacao_v2_miauby_encomenda_quote_created_idx
    ON cotacao_v2_miauby_encomenda_commands (quote_id, created_at DESC, id DESC)
  `);
  await pgPool.query(`
    CREATE TABLE IF NOT EXISTS cotacao_v2_rules (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      quote_id uuid NOT NULL REFERENCES cotacao_v2_quotes(id) ON DELETE CASCADE,
      name text NOT NULL,
      target text NOT NULL DEFAULT 'cell',
      column_key text NOT NULL DEFAULT 'categoria',
      operator text NOT NULL DEFAULT 'contains',
      value text NOT NULL DEFAULT '',
      background text NOT NULL DEFAULT '#fff7ed',
      color text NOT NULL DEFAULT '#7c2d12',
      show_timestamp boolean NOT NULL DEFAULT false,
      enabled boolean NOT NULL DEFAULT true,
      priority integer NOT NULL DEFAULT 100,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  await pgPool.query('ALTER TABLE cotacao_v2_rules ADD COLUMN IF NOT EXISTS show_timestamp boolean NOT NULL DEFAULT false');
  await pgPool.query("ALTER TABLE cotacao_v2_rules ALTER COLUMN target SET DEFAULT 'cell'");
  await pgPool.query(`
    UPDATE cotacao_v2_rules
    SET target = 'cell',
        updated_at = now()
    WHERE target IS DISTINCT FROM 'cell'
  `);
  await pgPool.query(`
    CREATE TABLE IF NOT EXISTS cotacao_v2_styles (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      quote_id uuid NOT NULL REFERENCES cotacao_v2_quotes(id) ON DELETE CASCADE,
      style_key text NOT NULL,
      scope text NOT NULL,
      row_id uuid NULL,
      column_key text NULL,
      background text NOT NULL DEFAULT '',
      color text NOT NULL DEFAULT '',
      updated_by text NULL,
      updated_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  await pgPool.query(`
    CREATE UNIQUE INDEX IF NOT EXISTS cotacao_v2_styles_quote_key_idx
    ON cotacao_v2_styles (quote_id, style_key)
  `);
  await pgPool.query(`
    CREATE TABLE IF NOT EXISTS cotacao_v2_column_audit (
      id bigserial PRIMARY KEY,
      quote_id uuid NOT NULL REFERENCES cotacao_v2_quotes(id) ON DELETE CASCADE,
      column_key text NOT NULL,
      action text NOT NULL,
      before jsonb NOT NULL DEFAULT '{}'::jsonb,
      after jsonb NOT NULL DEFAULT '{}'::jsonb,
      user_id integer NULL,
      username text NULL,
      client_id text NULL,
      created_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  await pgPool.query(`
    CREATE INDEX IF NOT EXISTS cotacao_v2_column_audit_quote_idx
    ON cotacao_v2_column_audit (quote_id, created_at DESC)
  `);
  await pgPool.query(`
    CREATE TABLE IF NOT EXISTS cotacao_v2_encomenda_reminders (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      quote_id uuid NOT NULL REFERENCES cotacao_v2_quotes(id) ON DELETE CASCADE,
      row_id uuid NOT NULL REFERENCES cotacao_v2_rows(id) ON DELETE CASCADE,
      status text NOT NULL DEFAULT 'pendente',
      produto text NOT NULL DEFAULT '',
      quantidade text NOT NULL DEFAULT '',
      categoria text NOT NULL DEFAULT '',
      original_text text NOT NULL DEFAULT '',
      row_values jsonb NOT NULL DEFAULT '{}'::jsonb,
      detected_at timestamptz NOT NULL DEFAULT now(),
      expected_at timestamptz NOT NULL,
      remind_at timestamptz NOT NULL,
      recipients jsonb NOT NULL DEFAULT '[]'::jsonb,
      recipient_mode text NOT NULL DEFAULT 'module:cotacao',
      attempts integer NOT NULL DEFAULT 0,
      max_attempts integer NOT NULL DEFAULT 3,
      last_attempt_at timestamptz NULL,
      next_attempt_at timestamptz NULL,
      sent_at timestamptz NULL,
      resolved_at timestamptz NULL,
      canceled_at timestamptz NULL,
      cancel_reason text NOT NULL DEFAULT '',
      error_summary text NOT NULL DEFAULT '',
      whatsapp_result jsonb NOT NULL DEFAULT '{}'::jsonb,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      CHECK (status IN ('pendente', 'enviado', 'erro', 'cancelado', 'resolvido'))
    )
  `);
  await pgPool.query(`
    ALTER TABLE cotacao_v2_encomenda_reminders
      ADD COLUMN IF NOT EXISTS recipient_mode text NOT NULL DEFAULT 'module:cotacao',
      ADD COLUMN IF NOT EXISTS next_attempt_at timestamptz NULL,
      ADD COLUMN IF NOT EXISTS max_attempts integer NOT NULL DEFAULT 3,
      ADD COLUMN IF NOT EXISTS whatsapp_result jsonb NOT NULL DEFAULT '{}'::jsonb
  `);
  await pgPool.query(`
    CREATE UNIQUE INDEX IF NOT EXISTS cotacao_v2_encomenda_reminders_quote_row_idx
    ON cotacao_v2_encomenda_reminders (quote_id, row_id)
  `);
  await pgPool.query(`
    CREATE INDEX IF NOT EXISTS cotacao_v2_encomenda_reminders_due_idx
    ON cotacao_v2_encomenda_reminders (status, remind_at, next_attempt_at, id)
    WHERE status IN ('pendente', 'erro')
  `);
  await ensurePerformanceIndexes();

  const quote = await getOrCreateDefaultQuote();
  await seedColumns(quote.id);
  await seedRows(quote.id);
}

async function ensurePerformanceIndexes() {
  for (const statement of PERFORMANCE_INDEX_STATEMENTS) {
    await pgPool.query(statement);
  }
}

async function listExpectedPerformanceIndexes() {
  const names = PERFORMANCE_INDEXES.map((index) => index.name);
  const result = await pgPool.query(
    `SELECT indexname
     FROM pg_indexes
     WHERE schemaname = 'public'
       AND indexname = ANY($1::text[])`,
    [names]
  );
  const found = new Set(result.rows.map((row) => row.indexname));
  return PERFORMANCE_INDEXES.map((index) => ({
    ...index,
    exists: found.has(index.name)
  }));
}

function jsonByteLength(value) {
  try {
    return Buffer.byteLength(JSON.stringify(value), 'utf8');
  } catch (_error) {
    return null;
  }
}

function parseEventCursor(value) {
  const cursor = Number.parseInt(String(value ?? '0'), 10);
  return Number.isSafeInteger(cursor) && cursor >= 0 ? cursor : null;
}

async function loadEventDelta(quoteId, after) {
  return withTransaction(pgPool, async (client) => {
    const latest = await client.query(
      'SELECT COALESCE(MAX(id), 0)::bigint AS id FROM cotacao_v2_events WHERE quote_id = $1',
      [quoteId]
    );
    const latestEventId = Number(latest.rows[0]?.id || 0);
    if (after >= latestEventId) {
      return {
        events: [],
        latestEventId,
        pendingEvents: 0,
        requiresSnapshot: false,
        reason: ''
      };
    }

    const count = await client.query(
      'SELECT COUNT(*)::int AS total FROM cotacao_v2_events WHERE quote_id = $1 AND id > $2',
      [quoteId, after]
    );
    const pendingEvents = Number(count.rows[0]?.total || 0);
    if (pendingEvents > DELTA_EVENT_LIMIT) {
      return {
        events: [],
        latestEventId,
        pendingEvents,
        requiresSnapshot: true,
        reason: 'event_limit'
      };
    }

    const result = await client.query(
      `SELECT id,
              type,
              row_id AS "rowId",
              column_key AS "columnKey",
              payload,
              user_id AS "userId",
              username,
              client_id AS "clientId",
              created_at AS "createdAt"
       FROM cotacao_v2_events
       WHERE quote_id = $1
         AND id > $2
       ORDER BY id ASC
       LIMIT $3`,
      [quoteId, after, DELTA_EVENT_LIMIT]
    );
    const snapshotEvent = result.rows.find((event) => SNAPSHOT_EVENT_TYPES.has(event.type));
    if (snapshotEvent) {
      return {
        events: [],
        latestEventId,
        pendingEvents,
        requiresSnapshot: true,
        reason: 'snapshot_event',
        snapshotEvent: {
          id: Number(snapshotEvent.id),
          type: snapshotEvent.type
        }
      };
    }

    return {
      events: result.rows.map((event) => ({ ...event, id: Number(event.id) })),
      latestEventId,
      pendingEvents,
      requiresSnapshot: false,
      reason: ''
    };
  }, { readOnlySnapshot: true });
}

async function getOrCreateDefaultQuote() {
  const current = await pgPool.query(
    "SELECT * FROM cotacao_v2_quotes WHERE status = 'active' ORDER BY created_at ASC LIMIT 1"
  );
  if (current.rows[0]) {
    return current.rows[0];
  }
  const created = await pgPool.query(
    'INSERT INTO cotacao_v2_quotes (name) VALUES ($1) RETURNING *',
    [DEFAULT_QUOTE_NAME]
  );
  return created.rows[0];
}

async function seedColumns(quoteId) {
  const columns = [
    ['ean', 'EAN', 'text', 1, 130, true, { fixed: true }],
    ['produto', 'PRODUTO', 'text', 2, 280, true, { fixed: true }],
    ['quantidade', 'QUANTIDADE', 'number', 3, 130, true, { fixed: true }],
    ['categoria', 'CATEGORIA', 'text', 4, 210, true, { fixed: true }],
    ['fornecedor_1', 'Anb', 'currency', 5, 150, false, { kind: 'distributor', tone: 'supplier-yellow' }],
    ['fornecedor_2', 'Profarma', 'currency', 6, 150, false, { kind: 'distributor', tone: 'supplier-blue' }],
    ['fornecedor_3', 'mauro', 'currency', 7, 150, false, { kind: 'distributor', tone: 'supplier-green' }],
    ['fornecedor_4', 'arthur', 'currency', 8, 150, false, { kind: 'distributor', tone: 'supplier-rose' }],
    ['fornecedor_5', 'Santa', 'currency', 9, 150, false, { kind: 'distributor', tone: 'supplier-purple' }],
    ['fornecedor_6', 'tom', 'currency', 10, 150, false, { kind: 'distributor', tone: 'supplier-orange' }],
    ['fornecedor_7', 'cimed', 'currency', 11, 150, false, { kind: 'distributor', tone: 'supplier-yellow' }],
    ['quem_ganhou', 'Ganhador', 'text', 12, 190, true, { fixed: true, computed: true, fallback: 'Sem vencedor', tone: 'winner' }]
  ];
  for (const column of columns) {
    await pgPool.query(
      `INSERT INTO cotacao_v2_columns (quote_id, key, label, type, position, width, locked, options)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)
       ON CONFLICT (quote_id, key)
       DO UPDATE SET label = CASE
                               WHEN EXCLUDED.locked
                                 OR COALESCE((EXCLUDED.options->>'fixed')::boolean, false)
                               THEN EXCLUDED.label
                               ELSE cotacao_v2_columns.label
                             END,
                     type = EXCLUDED.type,
                     position = CASE
                                  WHEN EXCLUDED.locked
                                    OR COALESCE((EXCLUDED.options->>'fixed')::boolean, false)
                                  THEN EXCLUDED.position
                                  ELSE cotacao_v2_columns.position
                                END,
                     locked = EXCLUDED.locked,
                     options = CASE
                                 WHEN EXCLUDED.locked
                                   OR COALESCE((EXCLUDED.options->>'fixed')::boolean, false)
                                 THEN EXCLUDED.options
                                 ELSE cotacao_v2_columns.options
                               END,
                     updated_at = now()`,
      [quoteId, ...column.slice(0, 6), JSON.stringify(column[6] || {})]
    );
  }

  await pgPool.query(
    `UPDATE cotacao_v2_columns
     SET options = jsonb_set(COALESCE(options, '{}'::jsonb), '{hidden}', 'true'::jsonb, true),
         position = 999,
         updated_at = now()
     WHERE quote_id = $1
       AND key = ANY($2::text[])`,
    [quoteId, ['observacao', 'status']]
  );

  await normalizeColumnOrder(quoteId);
}

async function normalizeColumnOrder(quoteId, db = pgPool) {
  const current = await db.query(
    `SELECT *
     FROM cotacao_v2_columns
     WHERE quote_id = $1
       AND COALESCE((options->>'hidden')::boolean, false) = false
     ORDER BY position ASC, created_at ASC, label ASC`,
    [quoteId]
  );
  const byKey = new Map(current.rows.map((column) => [column.key, column]));
  const fixedKeys = ['ean', 'produto', 'quantidade', 'categoria'];
  const ordered = [];
  fixedKeys.forEach((key) => {
    const column = byKey.get(key);
    if (column) ordered.push(column);
  });
  current.rows
    .filter((column) => isDistributorColumn(column) && !fixedKeys.includes(column.key))
    .forEach((column) => ordered.push(column));
  const winner = byKey.get('quem_ganhou');
  if (winner) ordered.push(winner);

  for (let index = 0; index < ordered.length; index += 1) {
    await db.query(
      'UPDATE cotacao_v2_columns SET position = $3, updated_at = now() WHERE quote_id = $1 AND key = $2',
      [quoteId, ordered[index].key, index + 1]
    );
  }
}

async function visibleColumns(quoteId, db = pgPool) {
  const result = await db.query(
    `SELECT *
     FROM cotacao_v2_columns
     WHERE quote_id = $1
       AND COALESCE((options->>'hidden')::boolean, false) = false
     ORDER BY position ASC, label ASC`,
    [quoteId]
  );
  return result.rows;
}

async function seedRows(quoteId) {
  await withTransaction(pgPool, async (client) => {
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`cotacao_v2_events:${quoteId}`]);
    const current = await client.query(
      'SELECT 1 FROM cotacao_v2_rows WHERE quote_id = $1 AND deleted_at IS NULL LIMIT 1', [quoteId]
    );
    if (!current.rows.length) await addRowsInTransaction(client, quoteId, 5);
  });
}

async function loadSheet() {
  const quote = await getOrCreateDefaultQuote();
  return withTransaction(pgPool, async (client) => {
    const columns = await client.query(
        `SELECT * FROM cotacao_v2_columns
         WHERE quote_id = $1
           AND COALESCE((options->>'hidden')::boolean, false) = false
         ORDER BY position ASC, label ASC`,
        [quote.id]
      );
    const rows = await client.query(
        `SELECT * FROM cotacao_v2_rows
         WHERE quote_id = $1
           AND deleted_at IS NULL
         ORDER BY position ASC, id ASC`,
        [quote.id]
      );
    const rules = await client.query('SELECT * FROM cotacao_v2_rules WHERE quote_id = $1 ORDER BY priority ASC, created_at ASC', [quote.id]);
    const styles = await client.query(
        `SELECT id,
                style_key AS "styleKey",
                scope,
                row_id AS "rowId",
                column_key AS "columnKey",
                background,
                color,
                updated_by AS "updatedBy",
                updated_at AS "updatedAt"
         FROM cotacao_v2_styles
         WHERE quote_id = $1
         ORDER BY updated_at ASC`,
        [quote.id]
      );
    const lastEvent = await client.query('SELECT COALESCE(MAX(id), 0)::bigint AS id FROM cotacao_v2_events WHERE quote_id = $1', [quote.id]);
    return {
      quote,
      columns: columns.rows,
      rows: rows.rows.map((row) => ({
        id: row.id,
        position: row.position,
        values: row.values || {},
        version: Number(row.version),
        updatedAt: row.updated_at
      })),
      rules: rules.rows,
      styles: styles.rows,
      lastEventId: Number(lastEvent.rows[0].id)
    };
  }, { readOnlySnapshot: true });
}

function columnOption(column, key) {
  const value = column?.options?.[key];
  return value === true || value === 1 || value === '1' || value === 'true';
}

function isHiddenColumn(column) {
  return columnOption(column, 'hidden');
}

function isComputedColumn(column) {
  return columnOption(column, 'computed');
}

async function findColumnByKey(quoteId, columnKey, { visibleOnly = false, editableOnly = false } = {}, db = pgPool) {
  const key = String(columnKey || '');
  if (!key) return null;
  const result = await db.query(
    `SELECT *
     FROM cotacao_v2_columns
     WHERE quote_id = $1
       AND key = $2
     LIMIT 1`,
    [quoteId, key]
  );
  const column = result.rows[0] || null;
  if (!column) return null;
  if (visibleOnly && isHiddenColumn(column)) return null;
  if (editableOnly && isComputedColumn(column)) return null;
  return column;
}

async function editableColumnKeySet(quoteId, columnKeys) {
  const keys = [...new Set((columnKeys || []).map((key) => String(key || '')).filter(Boolean))];
  if (!keys.length) return new Set();
  const result = await pgPool.query(
    `SELECT key
     FROM cotacao_v2_columns
     WHERE quote_id = $1
       AND key = ANY($2::text[])
       AND COALESCE((options->>'hidden')::boolean, false) = false
       AND COALESCE((options->>'computed')::boolean, false) = false`,
    [quoteId, keys]
  );
  return new Set(result.rows.map((row) => row.key));
}

async function visibleColumnKeySet(quoteId, columnKeys) {
  const keys = [...new Set((columnKeys || []).map((key) => String(key || '')).filter(Boolean))];
  if (!keys.length) return new Set();
  const result = await pgPool.query(
    `SELECT key
     FROM cotacao_v2_columns
     WHERE quote_id = $1
       AND key = ANY($2::text[])
       AND COALESCE((options->>'hidden')::boolean, false) = false`,
    [quoteId, keys]
  );
  return new Set(result.rows.map((row) => row.key));
}

async function activeRowIdSet(quoteId, rowIds) {
  const ids = [...new Set((rowIds || []).map((id) => String(id || '')).filter(Boolean))];
  if (!ids.length) return new Set();
  if (ids.some((id) => !isUuid(id))) return new Set();
  const result = await pgPool.query(
    `SELECT id::text AS id
     FROM cotacao_v2_rows
     WHERE quote_id = $1
       AND id = ANY($2::uuid[])
       AND deleted_at IS NULL`,
    [quoteId, ids]
  );
  return new Set(result.rows.map((row) => row.id));
}

async function activeRowExists(quoteId, rowId) {
  const id = String(rowId || '');
  if (!id) return false;
  const result = await pgPool.query(
    `SELECT 1
     FROM cotacao_v2_rows
     WHERE quote_id = $1
       AND id = $2
       AND deleted_at IS NULL
     LIMIT 1`,
    [quoteId, id]
  );
  return Boolean(result.rows[0]);
}

async function addRowsInTransaction(client, quoteId, count, valuesList = []) {
  const total = Math.max(1, Math.min(Number(count || valuesList.length || 1), 200));
  await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`cotacao_v2_events:${quoteId}`]);
  await client.query('SELECT id FROM cotacao_v2_quotes WHERE id = $1 FOR UPDATE', [quoteId]);
  const maxPosition = await client.query(
    'SELECT COALESCE(MAX(position), 0)::int AS position FROM cotacao_v2_rows WHERE quote_id = $1 AND deleted_at IS NULL',
    [quoteId]
  );
  const basePosition = maxPosition.rows[0].position;
  const placeholders = [];
  const params = [quoteId];
  for (let index = 0; index < total; index += 1) {
    params.push(basePosition + index + 1, JSON.stringify(valuesList[index] || {}));
    const positionParam = params.length - 1;
    const valuesParam = params.length;
    placeholders.push(`($1, $${positionParam}, $${valuesParam}::jsonb)`);
  }
  const inserted = await client.query(
    `INSERT INTO cotacao_v2_rows (quote_id, position, values)
     VALUES ${placeholders.join(', ')}
     RETURNING id, position, values, version, updated_at`,
    params
  );
  return inserted.rows
    .sort((a, b) => Number(a.position) - Number(b.position))
    .map((row) => ({
      id: row.id,
      position: row.position,
      values: row.values || {},
      version: Number(row.version),
      updatedAt: row.updated_at
    }));
}

async function insertRowsAtInTransaction(client, quoteId, anchorRowId, placement = 'below', count = 1) {
  const total = Math.max(1, Math.min(Number(count || 1), 50));
  await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`cotacao_v2_events:${quoteId}`]);
  await client.query('SELECT id FROM cotacao_v2_quotes WHERE id = $1 FOR UPDATE', [quoteId]);
  const current = await client.query(
    `SELECT id
     FROM cotacao_v2_rows
     WHERE quote_id = $1
       AND deleted_at IS NULL
     ORDER BY position ASC, id ASC
     FOR UPDATE`,
    [quoteId]
  );
  const ids = current.rows.map((row) => row.id);
  const anchorIndex = ids.indexOf(anchorRowId);
  if (anchorIndex === -1) {
    return { rows: [], positions: [], anchorMissing: true };
  }
  const insertIndex = anchorIndex + (placement === 'above' ? 0 : 1);
  const inserted = [];
  for (let index = 0; index < total; index += 1) {
    const row = await client.query(
      `INSERT INTO cotacao_v2_rows (quote_id, position, values)
       VALUES ($1, $2, '{}'::jsonb)
       RETURNING id, position, values, version, updated_at`,
      [quoteId, ids.length + index + 1]
    );
    inserted.push({
      id: row.rows[0].id,
      position: row.rows[0].position,
      values: row.rows[0].values || {},
      version: Number(row.rows[0].version),
      updatedAt: row.rows[0].updated_at
    });
  }
  const ordered = [
    ...ids.slice(0, insertIndex),
    ...inserted.map((row) => row.id),
    ...ids.slice(insertIndex)
  ];
  for (let index = 0; index < ordered.length; index += 1) {
    await client.query('UPDATE cotacao_v2_rows SET position = $2, updated_at = now() WHERE id = $1', [
      ordered[index],
      index + 1
    ]);
  }
  const positions = ordered.map((id, index) => ({ id, position: index + 1 }));
  inserted.forEach((row) => {
    row.position = ordered.indexOf(row.id) + 1;
  });
  return { rows: inserted, positions, anchorMissing: false };
}

function isDistributorColumn(column) {
  return column
    && column.locked !== true
    && (column.options?.kind === 'distributor'
      || String(column.key || '').startsWith('fornecedor_')
      || String(column.key || '').startsWith('distribuidora_'));
}

function sanitizeColumnLabel(value, fallback) {
  const label = String(value || '').trim().replace(/\s+/g, ' ').slice(0, 36);
  return label || fallback;
}

async function addDistributorColumn(quoteId, anchorKey, placement, label, client = null) {
  if (!client) {
    return withTransaction(pgPool, (db) => addDistributorColumn(quoteId, anchorKey, placement, label, db));
  }
  await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`cotacao_v2_events:${quoteId}`]);
  const current = await client.query(
    `SELECT *
     FROM cotacao_v2_columns
     WHERE quote_id = $1
       AND COALESCE((options->>'hidden')::boolean, false) = false
     ORDER BY position ASC, label ASC
     FOR UPDATE`,
    [quoteId]
  );
  const columns = current.rows;
  const distributorCount = columns.filter(isDistributorColumn).length;
  const winnerIndex = Math.max(0, columns.findIndex((column) => column.key === 'quem_ganhou'));
  const anchorIndex = columns.findIndex((column) => column.key === anchorKey && isDistributorColumn(column));
  const insertIndex = anchorIndex === -1
    ? winnerIndex
    : anchorIndex + (placement === 'before' ? 0 : 1);
  const key = `distribuidora_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
  const finalLabel = sanitizeColumnLabel(label, `Distribuidora ${distributorCount + 1}`);
  const inserted = await client.query(
    `INSERT INTO cotacao_v2_columns (quote_id, key, label, type, position, width, locked, options)
     VALUES ($1, $2, $3, 'currency', $4, 150, false, $5::jsonb)
     RETURNING *`,
    [quoteId, key, finalLabel, columns.length + 1, JSON.stringify({ kind: 'distributor', tone: 'supplier-custom' })]
  );
  const ordered = [
    ...columns.slice(0, insertIndex).map((column) => column.key),
    key,
    ...columns.slice(insertIndex).map((column) => column.key)
  ];
  for (let index = 0; index < ordered.length; index += 1) {
    await client.query(
      'UPDATE cotacao_v2_columns SET position = $3, updated_at = now() WHERE quote_id = $1 AND key = $2',
      [quoteId, ordered[index], index + 1]
    );
  }
  return inserted.rows[0];
}

async function logColumnAudit({ quoteId, columnKey, action, before = {}, after = {}, user, clientId = null, db = pgPool }) {
  await db.query(
    `INSERT INTO cotacao_v2_column_audit (quote_id, column_key, action, before, after, user_id, username, client_id)
     VALUES ($1, $2, $3, $4::jsonb, $5::jsonb, $6, $7, $8)`,
    [
      quoteId,
      columnKey,
      action,
      JSON.stringify(before || {}),
      JSON.stringify(after || {}),
      user?.id || null,
      user?.username || null,
      clientId
    ]
  );
}

async function renameDistributorColumn(quoteId, columnKey, label, user, clientId, db = pgPool) {
  const current = await db.query(
    `SELECT *
     FROM cotacao_v2_columns
     WHERE quote_id = $1
       AND key = $2
       AND COALESCE((options->>'hidden')::boolean, false) = false
     LIMIT 1`,
    [quoteId, columnKey]
  );
  const column = current.rows[0];
  if (!isDistributorColumn(column)) {
    const error = new Error('Somente distribuidoras podem ser renomeadas.');
    error.status = 422;
    throw error;
  }
  const nextLabel = sanitizeColumnLabel(label, column.label);
  const updated = await db.query(
    `UPDATE cotacao_v2_columns
     SET label = $3, updated_at = now()
     WHERE quote_id = $1 AND key = $2
     RETURNING *`,
    [quoteId, columnKey, nextLabel]
  );
  await logColumnAudit({
    quoteId,
    columnKey,
    action: 'rename',
    before: { label: column.label },
    after: { label: updated.rows[0].label },
    user,
    clientId,
    db
  });
  return updated.rows[0];
}

async function moveDistributorColumn(quoteId, columnKey, direction, user, clientId, client = null) {
  if (!client) {
    return withTransaction(pgPool, (db) => moveDistributorColumn(quoteId, columnKey, direction, user, clientId, db));
  }
  await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`cotacao_v2_events:${quoteId}`]);
  const current = await client.query(
    `SELECT *
     FROM cotacao_v2_columns
     WHERE quote_id = $1
       AND COALESCE((options->>'hidden')::boolean, false) = false
     ORDER BY position ASC, label ASC
     FOR UPDATE`,
    [quoteId]
  );
  const columns = current.rows;
  const column = columns.find((item) => item.key === columnKey);
  if (!isDistributorColumn(column)) {
    const error = new Error('Somente distribuidoras podem ser reordenadas.');
    error.status = 422;
    throw error;
  }
  const distributors = columns.filter(isDistributorColumn);
  const fromIndex = distributors.findIndex((item) => item.key === columnKey);
  const delta = direction === 'left' ? -1 : 1;
  const toIndex = fromIndex + delta;
  if (toIndex < 0 || toIndex >= distributors.length) {
    return column;
  }
  const reordered = distributors.slice();
  const [moved] = reordered.splice(fromIndex, 1);
  reordered.splice(toIndex, 0, moved);
  let distributorIndex = 0;
  const ordered = columns.map((item) => (isDistributorColumn(item) ? reordered[distributorIndex++] : item));
  for (let index = 0; index < ordered.length; index += 1) {
    await client.query(
      'UPDATE cotacao_v2_columns SET position = $3, updated_at = now() WHERE quote_id = $1 AND key = $2',
      [quoteId, ordered[index].key, index + 1]
    );
  }
  await logColumnAudit({
    quoteId,
    columnKey,
    action: 'move',
    before: { position: column.position },
    after: { direction, fromIndex, toIndex },
    user,
    clientId,
    db: client
  });
  return { ...column, position: toIndex + 1 };
}

function normalizeStyleTarget(body) {
  const scope = String(body.scope || '');
  const rowId = body.rowId ? String(body.rowId) : null;
  const columnKey = body.columnKey ? String(body.columnKey) : null;
  if (!['row', 'column', 'cell'].includes(scope)) return null;
  if (scope === 'row' && !rowId) return null;
  if (scope === 'column' && !columnKey) return null;
  if (scope === 'cell' && (!rowId || !columnKey)) return null;
  return {
    scope,
    rowId,
    columnKey,
    styleKey: `${scope}:${rowId || ''}:${columnKey || ''}`
  };
}

function normalizeStylePayload(body) {
  const scope = String(body.scope || '');
  const rowId = body.rowId ? String(body.rowId) : null;
  const columnKey = body.columnKey ? String(body.columnKey) : null;
  const background = String(body.background || '').trim();
  const color = String(body.color || '').trim();
  if (!['row', 'column', 'cell'].includes(scope)) {
    return null;
  }
  if (scope === 'row' && !rowId) {
    return null;
  }
  if (scope === 'column' && !columnKey) {
    return null;
  }
  if (scope === 'cell' && (!rowId || !columnKey)) {
    return null;
  }
  if (!/^#[0-9a-f]{6}$/i.test(background)) {
    return null;
  }
  return {
    scope,
    rowId,
    columnKey,
    background,
    color: /^#[0-9a-f]{6}$/i.test(color) ? color : '',
    styleKey: `${scope}:${rowId || ''}:${columnKey || ''}`
  };
}

function parsePriceForWinner(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return null;
  const cleaned = raw.replace(/[^\d,.-]/g, '');
  if (!cleaned || cleaned === '-' || cleaned === ',' || cleaned === '.') return null;
  const normalized = cleaned.includes(',')
    ? cleaned.replace(/\./g, '').replace(',', '.')
    : cleaned;
  const number = Number(normalized);
  return Number.isFinite(number) && number > 0 ? number : null;
}

function computeWinnerForRow(row, columns) {
  const distributors = columns.filter(isDistributorColumn);
  let best = null;
  let winners = [];
  distributors.forEach((column) => {
    const price = parsePriceForWinner(row.values?.[column.key]);
    if (price === null) return;
    if (best === null || price < best) {
      best = price;
      winners = [column];
      return;
    }
    if (price === best) winners.push(column);
  });
  if (!winners.length) return 'Sem vencedor';
  if (winners.length > 1) return `Empate: ${winners.map((column) => column.label).join(', ')}`;
  return winners[0].label;
}

function isUuid(value) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(value || ''));
}

function matrixFromSheet(sheet) {
  const columns = sheet.columns;
  const headers = [...columns.map((column) => column.label), 'cotacao_row_id'];
  const values = sheet.rows.map((row) => columns.map((column) => {
    if (column.key === 'quem_ganhou' || column.options?.computed === true) {
      return computeWinnerForRow(row, columns);
    }
    return String(row.values?.[column.key] ?? '');
  }).concat(row.id));
  return [headers, ...values];
}

function rowsFromMatrix(matrix, columns) {
  const rows = Array.isArray(matrix) ? matrix : [];
  if (!rows.length) return [];
  const headers = rows[0].map((value) => String(value || '').trim().toLowerCase());
  const idIndex = ['cotacao_row_id', '_cotacao_row_id', 'row_id', 'id'].map((name) => headers.indexOf(name)).find((index) => index !== -1);
  const editableColumns = columns.filter((column) => column.options?.computed !== true);
  const indexByColumn = new Map();
  editableColumns.forEach((column, fallbackIndex) => {
    const labelIndex = headers.indexOf(String(column.label || '').trim().toLowerCase());
    const keyIndex = headers.indexOf(String(column.key || '').trim().toLowerCase());
    indexByColumn.set(column.key, labelIndex !== -1 ? labelIndex : (keyIndex !== -1 ? keyIndex : fallbackIndex));
  });
  return rows.slice(1)
    .filter((row) => Array.isArray(row) && row.some((value) => String(value ?? '').trim() !== ''))
    .map((row) => {
      const values = {};
      editableColumns.forEach((column) => {
        values[column.key] = String(row[indexByColumn.get(column.key)] ?? '');
      });
      const id = idIndex >= 0 && isUuid(row[idIndex]) ? String(row[idIndex]) : null;
      return { id, values };
    });
}

async function replaceRowsFromImport(quoteId, rows, beforeCommit = null) {
  const client = await pgPool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`cotacao_v2_events:${quoteId}`]);
    const incomingIds = rows.map((row) => row.id).filter(Boolean);
    if (incomingIds.length) {
      await client.query(
        `UPDATE cotacao_v2_rows
         SET deleted_at = now(), updated_at = now()
         WHERE quote_id = $1
           AND deleted_at IS NULL
           AND id <> ALL($2::uuid[])`,
        [quoteId, incomingIds]
      );
    } else {
      await client.query('UPDATE cotacao_v2_rows SET deleted_at = now(), updated_at = now() WHERE quote_id = $1 AND deleted_at IS NULL', [quoteId]);
    }
    const inserted = [];
    for (let index = 0; index < rows.length; index += 1) {
      const rowId = rows[index].id;
      const values = rows[index].values || {};
      const result = rowId
        ? await client.query(
          `INSERT INTO cotacao_v2_rows (id, quote_id, position, values, deleted_at)
           VALUES ($1, $2, $3, $4::jsonb, NULL)
           ON CONFLICT (id)
           DO UPDATE SET position = EXCLUDED.position,
                         values = EXCLUDED.values,
                         version = cotacao_v2_rows.version + 1,
                         deleted_at = NULL,
                         updated_at = now()
           RETURNING id, position, values, version, updated_at`,
          [rowId, quoteId, index + 1, JSON.stringify(values)]
        )
        : await client.query(
          `INSERT INTO cotacao_v2_rows (quote_id, position, values)
           VALUES ($1, $2, $3::jsonb)
           RETURNING id, position, values, version, updated_at`,
          [quoteId, index + 1, JSON.stringify(values)]
        );
      inserted.push({
        id: result.rows[0].id,
        position: result.rows[0].position,
        values: result.rows[0].values || {},
        version: Number(result.rows[0].version),
        updatedAt: result.rows[0].updated_at
      });
    }
    if (!inserted.length) {
      const empty = await client.query(
        `INSERT INTO cotacao_v2_rows (quote_id, position, values)
         VALUES ($1, 1, '{}'::jsonb)
         RETURNING id, position, values, version, updated_at`,
        [quoteId]
      );
      inserted.push({
        id: empty.rows[0].id,
        position: empty.rows[0].position,
        values: empty.rows[0].values || {},
        version: Number(empty.rows[0].version),
        updatedAt: empty.rows[0].updated_at
      });
    }
    if (beforeCommit) await beforeCommit(client, inserted);
    await client.query('COMMIT');
    return inserted;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

function base64url(input) {
  return Buffer.from(input).toString('base64').replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/g, '');
}

async function googleCredentials() {
  if (GOOGLE_SHEETS_SERVICE_ACCOUNT_JSON) {
    return JSON.parse(GOOGLE_SHEETS_SERVICE_ACCOUNT_JSON);
  }
  if (GOOGLE_SHEETS_SERVICE_ACCOUNT_FILE) {
    return JSON.parse(await fs.readFile(GOOGLE_SHEETS_SERVICE_ACCOUNT_FILE, 'utf8'));
  }
  return null;
}

async function googleAccessToken() {
  const credentials = await googleCredentials();
  if (!credentials?.client_email || !credentials?.private_key) {
    const error = new Error('Google Sheets nao configurado.');
    error.status = 422;
    throw error;
  }
  const now = Math.floor(Date.now() / 1000);
  const header = { alg: 'RS256', typ: 'JWT' };
  const claim = {
    iss: credentials.client_email,
    scope: 'https://www.googleapis.com/auth/spreadsheets',
    aud: 'https://oauth2.googleapis.com/token',
    exp: now + 3600,
    iat: now
  };
  const unsigned = `${base64url(JSON.stringify(header))}.${base64url(JSON.stringify(claim))}`;
  const privateKey = String(credentials.private_key).replace(/\\n/g, '\n');
  const signature = crypto.sign('RSA-SHA256', Buffer.from(unsigned), privateKey);
  const assertion = `${unsigned}.${base64url(signature)}`;
  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion
    })
  });
  const data = await response.json();
  if (!response.ok) {
    const error = new Error(data.error_description || data.error || 'Falha no token Google.');
    error.status = 502;
    throw error;
  }
  return data.access_token;
}

async function googleSheetsRequest(method, range, body = null) {
  if (!GOOGLE_SHEETS_SPREADSHEET_ID) {
    const error = new Error('GOOGLE_SHEETS_SPREADSHEET_ID nao configurado.');
    error.status = 422;
    throw error;
  }
  const token = await googleAccessToken();
  const rangePath = encodeURIComponent(range);
  const suffix = method === 'PUT' ? '?valueInputOption=USER_ENTERED' : '';
  const response = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${GOOGLE_SHEETS_SPREADSHEET_ID}/values/${rangePath}${suffix}`,
    {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json'
      },
      body: body ? JSON.stringify(body) : undefined
    }
  );
  const data = await response.json();
  if (!response.ok) {
    const error = new Error(data.error?.message || 'Falha na API do Google Sheets.');
    error.status = 502;
    throw error;
  }
  return data;
}

async function createBackup(quoteId, username) {
  await fs.mkdir(BACKUP_DIR, { recursive: true });
  const sheet = await loadSheet();
  const audit = await pgPool.query(
    `SELECT id, column_key, action, before, after, username, client_id, created_at
     FROM cotacao_v2_column_audit
     WHERE quote_id = $1
     ORDER BY id ASC`,
    [quoteId]
  );
  const payload = {
    kind: 'wimifarma-cotacao-v2-backup',
    createdAt: new Date().toISOString(),
    createdBy: username || null,
    sheet,
    columnAudit: audit.rows
  };
  const name = `cotacao-v2-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
  const file = path.join(BACKUP_DIR, name);
  await fs.writeFile(file, JSON.stringify(payload, null, 2), 'utf8');
  return { name, file, bytes: Buffer.byteLength(JSON.stringify(payload)) };
}

async function listBackups() {
  await fs.mkdir(BACKUP_DIR, { recursive: true });
  const files = await fs.readdir(BACKUP_DIR);
  const backups = [];
  for (const file of files.filter((item) => /^cotacao-v2-.+\.json$/.test(item))) {
    const stat = await fs.stat(path.join(BACKUP_DIR, file));
    backups.push({ name: file, bytes: stat.size, updatedAt: stat.mtime.toISOString() });
  }
  return backups.sort((a, b) => b.name.localeCompare(a.name));
}

async function restoreBackup(backupName, quoteId, beforeCommit = null) {
  if (!/^cotacao-v2-[\w.-]+\.json$/.test(backupName)) {
    const error = new Error('Backup invalido.');
    error.status = 422;
    throw error;
  }
  const file = path.join(BACKUP_DIR, backupName);
  const payload = JSON.parse(await fs.readFile(file, 'utf8'));
  if (payload.kind !== 'wimifarma-cotacao-v2-backup') {
    const error = new Error('Arquivo de backup nao reconhecido.');
    error.status = 422;
    throw error;
  }
  const sheet = payload.sheet || {};
  const columns = Array.isArray(sheet.columns) ? sheet.columns : [];
  const rows = Array.isArray(sheet.rows) ? sheet.rows : [];
  const rules = Array.isArray(sheet.rules) ? sheet.rules : [];
  const styles = Array.isArray(sheet.styles) ? sheet.styles : [];
  const backupRowIds = rows.filter((row) => isUuid(row?.id)).map((row) => String(row.id).toLowerCase());
  if (new Set(backupRowIds).size !== backupRowIds.length) {
    const error = new Error('Backup contem IDs de linha duplicados.');
    error.status = 422;
    throw error;
  }
  const client = await pgPool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`cotacao_v2_events:${quoteId}`]);
    await client.query('DELETE FROM cotacao_v2_styles WHERE quote_id = $1', [quoteId]);
    await client.query('DELETE FROM cotacao_v2_rules WHERE quote_id = $1', [quoteId]);
    await client.query(
      `UPDATE cotacao_v2_rows
       SET deleted_at = now(), updated_at = now()
       WHERE quote_id = $1 AND deleted_at IS NULL AND id <> ALL($2::uuid[])`,
      [quoteId, backupRowIds]
    );
    const backupColumnKeys = columns.map((column) => String(column?.key || '')).filter(Boolean);
    if (backupColumnKeys.length) {
      await client.query(
        `UPDATE cotacao_v2_columns
         SET options = jsonb_set(COALESCE(options, '{}'::jsonb), '{hidden}', 'true'::jsonb, true),
             updated_at = now()
         WHERE quote_id = $1
           AND locked = false
           AND key <> ALL($2::text[])`,
        [quoteId, backupColumnKeys]
      );
    }

    for (const column of columns) {
      if (!column?.key) continue;
      await client.query(
        `INSERT INTO cotacao_v2_columns (quote_id, key, label, type, position, width, locked, options)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)
         ON CONFLICT (quote_id, key)
         DO UPDATE SET label = EXCLUDED.label,
                       type = EXCLUDED.type,
                       position = EXCLUDED.position,
                       width = EXCLUDED.width,
                       locked = EXCLUDED.locked,
                       options = EXCLUDED.options,
                       updated_at = now()`,
        [
          quoteId,
          String(column.key),
          String(column.label || column.key),
          String(column.type || 'text'),
          Number(column.position || 0),
          Number(column.width || 160),
          Boolean(column.locked),
          JSON.stringify(column.options || {})
        ]
      );
    }

    const insertedRows = [];
    const rowIdMap = new Map();
    for (let index = 0; index < rows.length; index += 1) {
      const sourceRow = rows[index] || {};
      const backupId = isUuid(sourceRow.id) ? String(sourceRow.id).toLowerCase() : null;
      const result = backupId
        ? await client.query(
          `INSERT INTO cotacao_v2_rows (id, quote_id, position, values, version, meta)
           VALUES ($1, $2, $3, $4::jsonb, $5, $6::jsonb)
           ON CONFLICT (id)
           DO UPDATE SET position = EXCLUDED.position,
                         values = EXCLUDED.values,
                         meta = EXCLUDED.meta,
                         version = GREATEST(cotacao_v2_rows.version + 1, EXCLUDED.version),
                         deleted_at = NULL,
                         updated_at = now()
           WHERE cotacao_v2_rows.quote_id = EXCLUDED.quote_id
           RETURNING id, position, values, version, updated_at`,
          [
            backupId,
            quoteId,
            index + 1,
            JSON.stringify(sourceRow.values || {}),
            Number(sourceRow.version || 1),
            JSON.stringify(sourceRow.meta || {})
          ]
        )
        : await client.query(
          `INSERT INTO cotacao_v2_rows (quote_id, position, values, version, meta)
           VALUES ($1, $2, $3::jsonb, $4, $5::jsonb)
           RETURNING id, position, values, version, updated_at`,
          [
            quoteId,
            index + 1,
            JSON.stringify(sourceRow.values || {}),
            Number(sourceRow.version || 1),
            JSON.stringify(sourceRow.meta || {})
          ]
        );
      if (!result.rows.length) {
        const error = new Error('Backup contem linha pertencente a outra cotacao.');
        error.status = 422;
        throw error;
      }
      if (sourceRow.id) rowIdMap.set(String(sourceRow.id), result.rows[0].id);
      insertedRows.push({
        id: result.rows[0].id,
        position: result.rows[0].position,
        values: result.rows[0].values || {},
        version: Number(result.rows[0].version),
        updatedAt: result.rows[0].updated_at
      });
    }
    if (!insertedRows.length) {
      const result = await client.query(
        `INSERT INTO cotacao_v2_rows (quote_id, position, values)
         VALUES ($1, 1, '{}'::jsonb)
         RETURNING id, position, values, version, updated_at`,
        [quoteId]
      );
      insertedRows.push({
        id: result.rows[0].id,
        position: result.rows[0].position,
        values: result.rows[0].values || {},
        version: Number(result.rows[0].version),
        updatedAt: result.rows[0].updated_at
      });
    }

    for (const rule of rules) {
      await client.query(
        `INSERT INTO cotacao_v2_rules (quote_id, name, target, column_key, operator, value, background, color, show_timestamp, enabled, priority)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
        [
          quoteId,
          String(rule.name || 'Regra restaurada'),
          'cell',
          String(rule.column_key || rule.columnKey || 'categoria'),
          String(rule.operator || 'contains'),
          String(rule.value || ''),
          String(rule.background || '#fff7ed'),
          String(rule.color || '#7c2d12'),
          normalizeBoolean(rule.show_timestamp ?? rule.showTimestamp),
          rule.enabled !== false,
          Number(rule.priority || 100)
        ]
      );
    }

    for (const style of styles) {
      const styleKey = style.styleKey || style.style_key;
      if (!styleKey || !style.scope) continue;
      const restoredRowId = style.rowId || style.row_id || null;
      const rowId = restoredRowId ? (rowIdMap.get(String(restoredRowId)) || restoredRowId) : null;
      if ((style.scope === 'row' || style.scope === 'cell') && !rowId) continue;
      const styleColumnKey = style.columnKey || style.column_key || null;
      let safeStyleKey = String(styleKey);
      if (rowId && style.scope === 'row') {
        safeStyleKey = `row:${rowId}:`;
      } else if (rowId && style.scope === 'cell') {
        safeStyleKey = `cell:${rowId}:${styleColumnKey || ''}`;
      }
      await client.query(
        `INSERT INTO cotacao_v2_styles (quote_id, style_key, scope, row_id, column_key, background, color, updated_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT (quote_id, style_key)
         DO UPDATE SET background = EXCLUDED.background,
                       color = EXCLUDED.color,
                       updated_by = EXCLUDED.updated_by,
                       updated_at = now()`,
        [
          quoteId,
          safeStyleKey,
          String(style.scope),
          rowId,
          styleColumnKey,
          String(style.background || ''),
          String(style.color || ''),
          String(style.updatedBy || style.updated_by || 'restore')
        ]
      );
    }
    await normalizeColumnOrder(quoteId, client);
    if (beforeCommit) await beforeCommit(client, insertedRows);
    await client.query('COMMIT');
    return insertedRows;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function appendEvent({ quoteId, type, rowId = null, columnKey = null, payload = {}, user, clientId = null, db = pgPool }) {
  if (db === pgPool) {
    return withTransaction(pgPool, (client) => appendEvent({ quoteId, type, rowId, columnKey, payload, user, clientId, db: client }));
  }
  // Allocate IDs only while holding this lock until COMMIT. A later committed
  // event must never hide an earlier uncommitted ID from incremental polling.
  // Transactional writers acquire this same lock before row/quote locks.
  await db.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`cotacao_v2_events:${quoteId}`]);
  const result = await db.query(
    `INSERT INTO cotacao_v2_events (quote_id, type, row_id, column_key, payload, user_id, username, client_id)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8)
     RETURNING id, created_at`,
    [quoteId, type, rowId, columnKey, JSON.stringify(payload), user?.id || null, user?.username || null, clientId]
  );
  return result.rows[0];
}

async function rowForEncomendaReminder(quoteId, rowId) {
  if (!isUuid(rowId)) return null;
  const result = await pgPool.query(
    `SELECT id, quote_id, position, values, created_at, updated_at, deleted_at
     FROM cotacao_v2_rows
     WHERE quote_id = $1
       AND id = $2
     LIMIT 1`,
    [quoteId, rowId]
  );
  return result.rows[0] || null;
}

async function activeEncomendaReminderForRow(quoteId, rowId) {
  const result = await pgPool.query(
    `SELECT *
     FROM cotacao_v2_encomenda_reminders
     WHERE quote_id = $1
       AND row_id = $2
     LIMIT 1`,
    [quoteId, rowId]
  );
  return result.rows[0] || null;
}

async function cancelEncomendaReminder(quoteId, rowId, reason, { user = null, clientId = null, source = 'cotacao' } = {}) {
  const result = await pgPool.query(
    `UPDATE cotacao_v2_encomenda_reminders
     SET status = 'cancelado',
         canceled_at = now(),
         cancel_reason = $3,
         error_summary = '',
         next_attempt_at = NULL,
         updated_at = now()
     WHERE quote_id = $1
       AND row_id = $2
       AND status IN ('pendente', 'erro')
     RETURNING id, status, produto, quantidade, original_text, remind_at`,
    [quoteId, rowId, normalizeInternalText(reason, 220)]
  );
  const reminder = result.rows[0];
  if (!reminder) return null;
  await appendEvent({
    quoteId,
    type: 'encomenda_reminder_canceled',
    rowId,
    payload: {
      reminderId: reminder.id,
      status: 'cancelado',
      reason,
      source,
      summary: `Lembrete de encomenda cancelado: ${reason}`
    },
    user,
    clientId
  });
  return reminder;
}

async function syncEncomendaReminderForRow(quoteId, rowId, {
  user = null,
  clientId = null,
  source = 'cotacao',
  preserveCanceled = false,
} = {}) {
  const row = await rowForEncomendaReminder(quoteId, rowId);
  if (!row || row.deleted_at) {
    return cancelEncomendaReminder(quoteId, rowId, 'Linha removida antes do envio.', { user, clientId, source });
  }

  const context = encomendaContextFromValues(row.values || {});
  if (!context.hasEncomenda) {
    return cancelEncomendaReminder(quoteId, rowId, 'Texto de encomenda removido da linha.', { user, clientId, source });
  }

  const existing = await activeEncomendaReminderForRow(quoteId, rowId);
  if (existing && ['enviado', 'resolvido'].includes(existing.status)) {
    return existing;
  }
  if (existing?.status === 'cancelado' && preserveCanceled) {
    return existing;
  }

  const detectedAt = existing && existing.status !== 'cancelado'
    ? existing.detected_at
    : new Date();
  const remindAt = nextEncomendaReminderAt(detectedAt);
  const recipients = configuredEncomendaRecipientsForStorage();
  const recipientMode = configuredEncomendaRecipientPhones().length ? 'env' : 'module:cotacao';
  const payload = [
    quoteId,
    rowId,
    context.produto,
    context.quantidade,
    context.categoria,
    context.originalText,
    JSON.stringify(context.rowValues),
    detectedAt,
    remindAt,
    JSON.stringify(recipients),
    recipientMode,
    ENCOMENDA_REMINDER_MAX_ATTEMPTS
  ];

  if (!existing) {
    const inserted = await pgPool.query(
      `INSERT INTO cotacao_v2_encomenda_reminders (
         quote_id, row_id, produto, quantidade, categoria, original_text, row_values,
         detected_at, expected_at, remind_at, recipients, recipient_mode, max_attempts
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $9, $10::jsonb, $11, $12)
       RETURNING *`,
      payload
    );
    const reminder = inserted.rows[0];
    await appendEvent({
      quoteId,
      type: 'encomenda_reminder_created',
      rowId,
      columnKey: 'categoria',
      payload: {
        reminderId: reminder.id,
        status: reminder.status,
        remindAt: reminder.remind_at,
        produto: reminder.produto,
        quantidade: reminder.quantidade,
        recipientMode,
        source,
        summary: `Lembrete de encomenda criado para ${formatBrDateTime(reminder.remind_at)}.`
      },
      user,
      clientId
    });
    return reminder;
  }

  const changed = existing.status === 'cancelado'
    || String(existing.produto || '') !== context.produto
    || String(existing.quantidade || '') !== context.quantidade
    || String(existing.categoria || '') !== context.categoria
    || String(existing.original_text || '') !== context.originalText
    || String(existing.recipient_mode || '') !== recipientMode;
  const updated = await pgPool.query(
    `UPDATE cotacao_v2_encomenda_reminders
     SET status = 'pendente',
         produto = $3,
         quantidade = $4,
         categoria = $5,
         original_text = $6,
         row_values = $7::jsonb,
         detected_at = $8,
         expected_at = $9,
         remind_at = $9,
         recipients = $10::jsonb,
         recipient_mode = $11,
         max_attempts = $12,
         error_summary = '',
         next_attempt_at = NULL,
         canceled_at = NULL,
         cancel_reason = '',
         updated_at = now()
     WHERE quote_id = $1
       AND row_id = $2
     RETURNING *`,
    payload
  );
  const reminder = updated.rows[0];
  if (changed) {
    await appendEvent({
      quoteId,
      type: existing.status === 'cancelado' ? 'encomenda_reminder_created' : 'encomenda_reminder_updated',
      rowId,
      columnKey: 'categoria',
      payload: {
        reminderId: reminder.id,
        status: reminder.status,
        remindAt: reminder.remind_at,
        produto: reminder.produto,
        quantidade: reminder.quantidade,
        recipientMode,
        source,
        summary: existing.status === 'cancelado'
          ? `Lembrete de encomenda reativado para ${formatBrDateTime(reminder.remind_at)}.`
          : `Lembrete de encomenda atualizado para ${formatBrDateTime(reminder.remind_at)}.`
      },
      user,
      clientId
    });
  }
  return reminder;
}

async function syncEncomendaRemindersForRows(quoteId, rowIds, options = {}) {
  const ids = [...new Set((rowIds || []).map((id) => String(id || '')).filter(isUuid))];
  for (const rowId of ids) {
    try {
      await syncEncomendaReminderForRow(quoteId, rowId, options);
    } catch (error) {
      console.warn('[cotacao] encomenda reminder sync failed', { rowId, error: error.message });
    }
  }
}

async function syncEncomendaRemindersForQuote(quoteId, options = {}) {
  let result;
  try {
    result = await pgPool.query(
    `SELECT id::text AS row_id
       FROM cotacao_v2_rows
      WHERE quote_id = $1
        AND deleted_at IS NULL
     UNION
     SELECT row_id::text AS row_id
       FROM cotacao_v2_encomenda_reminders
      WHERE quote_id = $1
        AND status IN ('pendente', 'erro')`,
    [quoteId]
  );
  } catch (error) {
    console.warn('[cotacao] encomenda reminder quote query failed', { quoteId, error: error.message });
    return { rows: 0, synced: 0, failed: 1 };
  }
  const ids = result.rows.map((row) => String(row.row_id || '')).filter(isUuid);
  let synced = 0;
  let failed = 0;
  for (const rowId of ids) {
    try {
      await syncEncomendaReminderForRow(quoteId, rowId, options);
      synced += 1;
    } catch (error) {
      failed += 1;
      console.warn('[cotacao] encomenda reminder quote sync failed', { rowId, error: error.message });
    }
  }
  return { rows: ids.length, synced, failed };
}

async function postWhatsappEncomendaReminder(row) {
  if (!WHATSAPP_INTERNAL_TOKEN) throw new Error('whatsapp_internal_token_not_configured');
  if (!WHATSAPP_INTERNAL_BASE_URL) throw new Error('whatsapp_internal_base_url_not_configured');
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), ENCOMENDA_REMINDER_WHATSAPP_TIMEOUT_MS);
  const message = encomendaReminderMessage(row);
  try {
    const response = await fetch(`${WHATSAPP_INTERNAL_BASE_URL}/internal/cotacao-encomenda-reminder`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${WHATSAPP_INTERNAL_TOKEN}`,
        'X-Miauw-Internal-Token': WHATSAPP_INTERNAL_TOKEN
      },
      body: JSON.stringify({
        source: 'cotacao_encomenda_reminder',
        reminder_id: row.id,
        quote_id: row.quote_id,
        row_id: row.row_id,
        module_key: 'cotacao',
        recipients: configuredEncomendaRecipientPhones(),
        recipient_mode: row.recipient_mode || 'module:cotacao',
        message,
        produto: row.produto || '',
        quantidade: row.quantidade || '',
        original_text: row.original_text || '',
        detected_at: row.detected_at ? new Date(row.detected_at).toISOString() : '',
        remind_at: row.remind_at ? new Date(row.remind_at).toISOString() : ''
      }),
      signal: controller.signal
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || data.ok !== true) {
      throw new Error(normalizeInternalText(data.error || data.message || `whatsapp_http_${response.status}`, 180));
    }
    return data;
  } finally {
    clearTimeout(timeout);
  }
}

async function finishEncomendaReminder(row, status, summary, result = {}, options = {}) {
  const sent = status === 'enviado';
  const finalError = status === 'erro' && options.final === true;
  await pgPool.query(
    `UPDATE cotacao_v2_encomenda_reminders
     SET status = $2,
         sent_at = CASE WHEN $2 = 'enviado' THEN now() ELSE sent_at END,
         error_summary = $3,
         whatsapp_result = $4::jsonb,
         next_attempt_at = NULL,
         attempts = CASE WHEN $5::boolean THEN max_attempts ELSE attempts END,
         updated_at = now()
      WHERE id = $1`,
    [row.id, status, normalizeInternalText(summary, 255), JSON.stringify(result), finalError]
  );
  await appendEvent({
    quoteId: row.quote_id,
    type: sent ? 'encomenda_reminder_sent' : 'encomenda_reminder_error',
    rowId: row.row_id,
    columnKey: 'categoria',
    payload: {
      reminderId: row.id,
      status,
      summary,
      sent,
      final: finalError,
      finalReason: options.finalReason || '',
      result
    },
    user: { id: null, username: 'Miauby Whats' },
    clientId: 'miauby-whatsapp'
  });
}

async function retryEncomendaReminder(row, error, options = {}) {
  const policy = options.policy || encomendaReminderFailurePolicy(error);
  const summary = policy.summary || normalizeInternalText(error instanceof Error ? error.message : String(error), 255)
    || 'Falha ao enviar lembrete de encomenda.';
  if (policy.action === 'final') {
    await finishEncomendaReminder(row, 'erro', summary, { error: summary, reason: policy.reason }, {
      final: true,
      finalReason: policy.reason
    });
    return;
  }
  const maxAttempts = Number(row.max_attempts || ENCOMENDA_REMINDER_MAX_ATTEMPTS);
  if (Number(row.attempts || 0) >= maxAttempts) {
    await finishEncomendaReminder(row, 'erro', summary, { error: summary, attempts: row.attempts });
    return;
  }
  const retryMinutes = Math.max(1, Math.min(180, Number(policy.retryMinutes || ENCOMENDA_REMINDER_RETRY_DELAY_MINUTES)));
  await pgPool.query(
    `UPDATE cotacao_v2_encomenda_reminders
     SET status = 'erro',
         error_summary = $2,
         next_attempt_at = now() + ($3::text || ' minutes')::interval,
         updated_at = now()
      WHERE id = $1`,
    [row.id, summary, String(retryMinutes)]
  );
  await appendEvent({
    quoteId: row.quote_id,
    type: 'encomenda_reminder_error',
    rowId: row.row_id,
    columnKey: 'categoria',
    payload: {
      reminderId: row.id,
      status: 'erro',
      retryMinutes,
      retryReason: policy.reason || 'temporary_failure',
      summary: `Lembrete de encomenda reagendado apos falha: ${summary}`
    },
    user: { id: null, username: 'Miauby Whats' },
    clientId: 'miauby-whatsapp'
  });
}

async function processDueEncomendaReminders() {
  encomendaReminderWorkerState.lastRunAt = new Date();
  encomendaReminderWorkerState.lastProcessedCount = 0;
  try {
    if (!ENCOMENDA_REMINDER_ENABLED) {
      encomendaReminderWorkerState.lastFinishedAt = new Date();
      return;
    }
    const result = await pgPool.query(
      `WITH due AS (
         SELECT id
         FROM cotacao_v2_encomenda_reminders
         WHERE status IN ('pendente', 'erro')
           AND remind_at <= now()
           AND attempts < max_attempts
           AND (
             status = 'pendente'
             OR (next_attempt_at IS NOT NULL AND next_attempt_at <= now())
           )
          ORDER BY remind_at ASC, id ASC
          LIMIT 10
         FOR UPDATE SKIP LOCKED
       )
       UPDATE cotacao_v2_encomenda_reminders r
       SET attempts = r.attempts + 1,
           last_attempt_at = now(),
           updated_at = now()
       FROM due, cotacao_v2_rows row_data
       WHERE r.id = due.id
         AND row_data.id = r.row_id
       RETURNING r.*, row_data.values AS current_values, row_data.deleted_at AS row_deleted_at`
    );
    encomendaReminderWorkerState.lastProcessedCount = result.rows.length;

    for (const row of result.rows) {
      const context = encomendaContextFromValues(row.current_values || {});
      if (row.row_deleted_at || !context.hasEncomenda) {
        await cancelEncomendaReminder(row.quote_id, row.row_id, 'Linha removida ou deixou de ser encomenda antes do envio.', {
          user: { id: null, username: 'Miauby Whats' },
          clientId: 'miauby-whatsapp',
          source: 'worker'
        });
        continue;
      }
      const rowForMessage = {
        ...row,
        produto: context.produto,
        quantidade: context.quantidade,
        categoria: context.categoria,
        original_text: context.originalText
      };
      try {
        const data = await postWhatsappEncomendaReminder(rowForMessage);
        const sent = Number(data.sent || 0);
        const recipients = Number(data.recipients || 0);
        const errors = Array.isArray(data.errors) ? data.errors.map((item) => normalizeInternalText(item, 120)).filter(Boolean) : [];
        const alreadySent = data.already_sent === true
          || data.alreadySent === true
          || errors.includes('duplicate_cotacao_encomenda_reminder');
        if (sent > 0 || alreadySent) {
          const summary = alreadySent && sent <= 0
            ? 'Lembrete ja tinha sido enviado anteriormente; nao foi reenviado.'
            : `Lembrete enviado para ${sent} contato(s).`;
          await finishEncomendaReminder(rowForMessage, 'enviado', summary, data);
        } else {
          const policy = encomendaReminderFailurePolicy(
            errors[0] || (recipients === 0 ? 'Nenhum WhatsApp com card Cotacao configurado.' : 'Miauby Whats nao enviou o lembrete.'),
            { recipients }
          );
          if (policy.action === 'final') {
            await finishEncomendaReminder(rowForMessage, 'erro', policy.summary, data, {
              final: true,
              finalReason: policy.reason
            });
          } else {
            await retryEncomendaReminder(rowForMessage, policy.summary, { policy });
          }
        }
      } catch (error) {
        await retryEncomendaReminder(rowForMessage, error);
      }
    }
    encomendaReminderWorkerState.lastFinishedAt = new Date();
    encomendaReminderWorkerState.lastErrorSummary = '';
  } catch (error) {
    encomendaReminderWorkerState.lastErrorAt = new Date();
    encomendaReminderWorkerState.lastErrorSummary = normalizeInternalText(error instanceof Error ? error.message : String(error), 220);
    throw error;
  }
}

function isoDateOrNull(value) {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function safeReminderStatusRow(row) {
  if (!row) return null;
  return {
    id: String(row.id || ''),
    row_id: String(row.row_id || ''),
    status: String(row.status || ''),
    detected_at: isoDateOrNull(row.detected_at),
    remind_at: isoDateOrNull(row.remind_at),
    attempts: Number(row.attempts || 0),
    max_attempts: Number(row.max_attempts || 0),
    last_attempt_at: isoDateOrNull(row.last_attempt_at),
    next_attempt_at: isoDateOrNull(row.next_attempt_at),
    sent_at: isoDateOrNull(row.sent_at),
    updated_at: isoDateOrNull(row.updated_at),
    recipient_mode: String(row.recipient_mode || ''),
    error_summary: normalizeInternalText(row.error_summary || '', 180)
  };
}

async function encomendaReminderStatusSummary() {
  const dueWhere = `status IN ('pendente', 'erro')
    AND remind_at <= now()
    AND attempts < max_attempts
    AND (
      status = 'pendente'
      OR (next_attempt_at IS NOT NULL AND next_attempt_at <= now())
    )`;
  const [countsResult, dueResult, nextResult, lastAttemptResult, lastErrorResult, lastSentResult] = await Promise.all([
    pgPool.query(
      `SELECT status, COUNT(*)::int AS count
         FROM cotacao_v2_encomenda_reminders
        GROUP BY status
        ORDER BY status`
    ),
    pgPool.query(`SELECT COUNT(*)::int AS due_now FROM cotacao_v2_encomenda_reminders WHERE ${dueWhere}`),
    pgPool.query(
      `SELECT id, row_id, status, detected_at, remind_at, attempts, max_attempts,
              last_attempt_at, next_attempt_at, sent_at, updated_at, recipient_mode, error_summary
         FROM cotacao_v2_encomenda_reminders
        WHERE status IN ('pendente', 'erro')
        ORDER BY remind_at ASC, id ASC
        LIMIT 1`
    ),
    pgPool.query(
      `SELECT id, row_id, status, detected_at, remind_at, attempts, max_attempts,
              last_attempt_at, next_attempt_at, sent_at, updated_at, recipient_mode, error_summary
         FROM cotacao_v2_encomenda_reminders
        WHERE last_attempt_at IS NOT NULL
        ORDER BY last_attempt_at DESC
        LIMIT 1`
    ),
    pgPool.query(
      `SELECT id, row_id, status, detected_at, remind_at, attempts, max_attempts,
              last_attempt_at, next_attempt_at, sent_at, updated_at, recipient_mode, error_summary
         FROM cotacao_v2_encomenda_reminders
        WHERE error_summary <> '' OR status = 'erro'
        ORDER BY updated_at DESC
        LIMIT 1`
    ),
    pgPool.query(
      `SELECT id, row_id, status, detected_at, remind_at, attempts, max_attempts,
              last_attempt_at, next_attempt_at, sent_at, updated_at, recipient_mode, error_summary
         FROM cotacao_v2_encomenda_reminders
        WHERE sent_at IS NOT NULL
        ORDER BY sent_at DESC
        LIMIT 1`
    )
  ]);
  const counts = {};
  for (const row of countsResult.rows) {
    counts[String(row.status || '')] = Number(row.count || 0);
  }
  return {
    ok: true,
    source: 'cotacao-postgres',
    now: new Date().toISOString(),
    worker: {
      enabled: ENCOMENDA_REMINDER_ENABLED,
      interval_ms: ENCOMENDA_REMINDER_WORKER_INTERVAL_MS,
      max_attempts: ENCOMENDA_REMINDER_MAX_ATTEMPTS,
      retry_delay_minutes: ENCOMENDA_REMINDER_RETRY_DELAY_MINUTES,
      transport_retry_delay_minutes: ENCOMENDA_REMINDER_TRANSPORT_RETRY_DELAY_MINUTES,
      whatsapp_timeout_ms: ENCOMENDA_REMINDER_WHATSAPP_TIMEOUT_MS,
      last_run_at: isoDateOrNull(encomendaReminderWorkerState.lastRunAt),
      last_finished_at: isoDateOrNull(encomendaReminderWorkerState.lastFinishedAt),
      last_processed_count: encomendaReminderWorkerState.lastProcessedCount,
      last_error_at: isoDateOrNull(encomendaReminderWorkerState.lastErrorAt),
      last_error_summary: encomendaReminderWorkerState.lastErrorSummary
    },
    transport: {
      whatsapp_base_configured: Boolean(WHATSAPP_INTERNAL_BASE_URL),
      whatsapp_token_configured: Boolean(WHATSAPP_INTERNAL_TOKEN),
      explicit_recipients_configured: configuredEncomendaRecipientPhones().length > 0
    },
    reminders: {
      counts,
      due_now: Number(dueResult.rows[0]?.due_now || 0),
      next_pending: safeReminderStatusRow(nextResult.rows[0]),
      last_attempt: safeReminderStatusRow(lastAttemptResult.rows[0]),
      last_error: safeReminderStatusRow(lastErrorResult.rows[0]),
      last_sent: safeReminderStatusRow(lastSentResult.rows[0])
    }
  };
}

async function activePresence(quoteId) {
  const keys = await redis.keys(`cotacao:presence:${quoteId}:*`);
  if (!keys.length) {
    return [];
  }
  const values = await redis.mGet(keys);
  return values
    .filter(Boolean)
    .map((raw) => {
      try {
        return JSON.parse(raw);
      } catch {
        return null;
      }
    })
    .filter(Boolean)
    .sort((a, b) => String(a.username).localeCompare(String(b.username)));
}

function renderLogin(req, error = '') {
  const csrf = ensureCsrf(req);
  return `<!doctype html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Wimifarma Cotacao</title>
  <link rel="icon" href="${BASE_PATH}/favicon.svg">
  <link rel="stylesheet" href="${BASE_PATH}/styles.css?v=20260828-similar-products">
  <script src="${BASE_PATH}/login-runner.js?v=20260530a" defer></script>
</head>
<body class="login-page">
  <main class="login-shell">
    <section class="login-card">
      <img class="login-logo" src="${BASE_PATH}/logo-wimifarma.svg" alt="Wimifarma">
      <span class="login-kicker">Wimifarma Cotacao</span>
      <h1>Acesso da equipe</h1>
      <p>Entre para comparar fornecedores, precos e prioridades de compra.</p>
      ${error ? `<div class="login-alert">${e(error)}</div>` : ''}
      <form method="post" action="${BASE_PATH}/login.php" autocomplete="on">
        <input type="hidden" name="csrf_token" value="${e(csrf)}">
        <label>Usuario
          <input name="username" autocomplete="username" required autofocus>
        </label>
        <label>Senha
          <input name="password" type="password" autocomplete="current-password" required>
        </label>
        <button type="submit">Entrar na cotacao</button>
      </form>
    </section>
    <img class="login-runner login-runner-cat" src="${BASE_PATH}/assets/gato-hapy.gif" alt="" aria-hidden="true" data-login-runner>
  </main>
</body>
</html>`;
}

function renderApp(req) {
  const csrf = ensureCsrf(req);
  const user = userPublic(req.session.user);
  return `<!doctype html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="csrf-token" content="${e(csrf)}">
  <title>Cotação · Wimifarma</title>
  <link rel="icon" href="${BASE_PATH}/favicon.svg">
  <link rel="stylesheet" href="${BASE_PATH}/styles.css?v=20261223-leitura">
  <link rel="stylesheet" href="/miauw/widget.css?v=20260610-miauby-video">
</head>
<body class="app-page">
  <header class="app-header">
    <div class="app-brandline">
      <a class="brand" href="/">
        <img src="${BASE_PATH}/logo-wimifarma.svg" alt="Wimifarma">
      </a>
      <strong>Cotação</strong>
    </div>
    <nav class="app-actions" aria-label="Ações da cotação">
      <button type="button" id="exportCsvButton" title="Baixar em CSV"><svg viewBox="0 0 24 24" class="tool-icon" aria-hidden="true"><path d="M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5"/></svg>Baixar</button>
      <a href="/" aria-label="Voltar à Home"><svg viewBox="0 0 24 24" class="tool-icon" aria-hidden="true"><path d="M3 11 12 3l9 8M5 10v10h5v-6h4v6h5V10"/></svg><span>Home</span></a>
    </nav>
  </header>
  <main class="sheet-shell" data-user-id="${e(user.id)}" data-username="${e(user.username)}">
    <section class="sheet-topline">
      <label class="sheet-search"><svg viewBox="0 0 24 24" class="tool-icon" aria-hidden="true"><path d="M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0Zm-2 5 6 6"/></svg><input type="search" id="searchInput" placeholder="Buscar na planilha" aria-label="Buscar na planilha" autocomplete="off"></label>
      <div class="sheet-stats">
        <span id="rowCountBadge">0 itens</span>
        <div class="presence-inline presence-top" id="presenceList"></div>
        <strong id="presenceCount">1 pessoa usando</strong>
        <span id="saveStatus" class="save-status" role="status">Sincronizado</span>
      </div>
    </section>

    <section class="toolbar" aria-label="Ferramentas da cotação">
      <button type="button" id="undoButton" class="icon-button" title="Desfazer (Ctrl+Z)" aria-label="Desfazer (Ctrl+Z)"><svg viewBox="0 0 24 24" class="tool-icon" aria-hidden="true"><path d="M9 5 3 11l6 6M4 11h11a6 6 0 0 1 6 6v2"/></svg></button>
      <button type="button" id="redoButton" class="icon-button" title="Refazer (Ctrl+Y)" aria-label="Refazer (Ctrl+Y)"><svg viewBox="0 0 24 24" class="tool-icon" aria-hidden="true"><path d="m15 5 6 6-6 6M20 11H9a6 6 0 0 0-6 6v2"/></svg></button>
      <span class="tool-separator"></span>
      <select id="sheetFont" aria-label="Fonte da planilha" title="Fonte da planilha"><option value="system-ui">Sistema</option><option value="Arial">Arial</option><option value="Calibri">Calibri</option><option value="Verdana">Verdana</option><option value="monospace">Monoespaçada</option></select>
      <select id="sheetSize" aria-label="Tamanho da fonte" title="Tamanho da fonte"><option>12</option><option>14</option><option selected>16</option><option>18</option><option>20</option><option>22</option></select>
      <button type="button" class="icon-button" id="sheetBold" aria-label="Negrito na planilha" aria-pressed="true" title="Negrito na planilha">N</button>
      <label class="sheet-height" title="Altura mínima das linhas neste navegador">
        <svg viewBox="0 0 24 24" class="tool-icon" aria-hidden="true"><path d="M3 3h18M3 21h18M12 6v12m-3-9 3-3 3 3m-6 6 3 3 3-3"/></svg>
        <select id="sheetHeight" aria-label="Altura mínima das linhas">
          <option value="42">Auto</option><option value="56">56 px</option><option value="72">72 px</option><option value="96">96 px</option><option value="120">120 px</option>
        </select>
      </label>
      <span class="tool-separator"></span>
      <div class="paint-tools" aria-label="Cores rapidas">
        <button type="button" class="icon-button" id="paletteToggleButton" title="Cores" aria-label="Cores">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4a8 8 0 0 0 0 16h1.4a1.8 1.8 0 0 0 1.2-3.1 1.4 1.4 0 0 1 .9-2.5H17a3 3 0 0 0 3-3A7.4 7.4 0 0 0 12 4Z" fill="none" stroke="currentColor" stroke-width="1.8"/><circle cx="8.6" cy="10" r="1" fill="currentColor"/><circle cx="11.6" cy="8" r="1" fill="currentColor"/><circle cx="14.8" cy="9.5" r="1" fill="currentColor"/></svg>
        </button>
        <div class="paint-palette" id="paintPalette" hidden>
          ${renderPaintSwatches()}
        </div>
      </div>
      <button type="button" id="eraserButton" class="icon-button" title="Limpar cor da seleção" aria-label="Limpar cor da seleção"><svg viewBox="0 0 24 24" class="tool-icon" aria-hidden="true"><path d="m4 12 9-9 8 8-9 9H8l-5-5a2 2 0 0 1 1-3Zm3-3 8 8m-3 3h9"/></svg></button>
      <button type="button" id="rulesButton" title="Formatação condicional" aria-label="Formatação condicional"><svg viewBox="0 0 24 24" class="tool-icon" aria-hidden="true"><path d="M3 4h18v16H3zM3 10h18M9 10v10m4-5 2 2 3-4"/></svg><span>Regras</span></button>
      <button type="button" id="historyButton" title="Histórico da célula" aria-label="Histórico da célula"><svg viewBox="0 0 24 24" class="tool-icon" aria-hidden="true"><path d="M3 11a9 9 0 1 1 2 7M3 5v6h6m3-4v6l3 2"/></svg><span>Histórico</span></button>
    </section>

    <div class="cell-bar">
      <output id="cellAddress" aria-label="Célula selecionada">—</output>
      <input id="cellPreview" aria-label="Conteúdo da célula" readonly>
    </div>
    <section class="sheet-wrap" id="sheetWrap" aria-label="Planilha de cotação">
      <table class="sheet-table" id="sheetTable"></table>
      <div class="sheet-footer">
        <button type="button" id="addRowsFooterButton"><svg viewBox="0 0 24 24" class="tool-icon" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>Adicionar 5 linhas</button>
      </div>
    </section>
  </main>

  <div id="contextMenu" class="context-menu" hidden>
    <button type="button" data-action="row-above">Adicionar linha acima</button>
    <button type="button" data-action="row-below">Adicionar linha abaixo</button>
    <span class="context-divider"></span>
    <button type="button" data-action="open-palette">Cores</button>
    <button type="button" data-action="erase-color">Limpar cor</button>
    <span class="context-divider"></span>
    <button type="button" data-action="column-before">Adicionar distribuidora antes</button>
    <button type="button" data-action="column-after">Adicionar distribuidora depois</button>
    <button type="button" data-action="column-delete">Apagar distribuidora</button>
  </div>

  <div id="filterMenu" class="filter-menu" hidden></div>

  <dialog id="rulesDialog">
    <form method="dialog" class="dialog-card rules-dialog-card">
      <h2>Formatacao condicional</h2>
      <p>Regras so valem quando criadas aqui. Palavras como urgente ou encomenda nao tem gatilho escondido.</p>
      <div class="rules-form">
        <label>Coluna
          <select id="ruleColumn"></select>
        </label>
        <label>Operador
          <select id="ruleOperator">
            <option value="contains">Contem</option>
            <option value="equals">Igual</option>
            <option value="starts">Comeca com</option>
          </select>
        </label>
        <label>Valor
          <input id="ruleValue" type="text">
        </label>
        <label>Fundo
          <input id="ruleBg" type="color" value="#fff7ed">
        </label>
        <label class="rule-check">
          <input id="ruleTimestamp" type="checkbox">
          <span>Data/hora</span>
        </label>
        <button type="button" id="addRuleButton">Criar regra</button>
      </div>
      <div id="rulesList" class="rules-list"></div>
      <div class="dialog-actions">
        <button type="submit">Fechar</button>
      </div>
    </form>
  </dialog>

  <dialog id="historyDialog">
    <form method="dialog" class="dialog-card dialog-card-wide">
      <h2>Historico da celula</h2>
      <p id="historyHint">Selecione uma celula da grade para consultar o historico.</p>
      <div id="historyList" class="cell-history-list"></div>
      <div class="dialog-actions">
        <button type="submit">Fechar</button>
      </div>
    </form>
  </dialog>

  <dialog id="diagnosticsDialog">
    <form method="dialog" class="dialog-card dialog-card-wide">
      <h2>Diagnostico da Cotacao</h2>
      <div class="diagnostics-grid">
        <button type="button" id="refreshDiagnosticsButton">Atualizar diagnostico</button>
        <button type="button" id="googleExportButton">Exportar Google Sheets</button>
        <button type="button" id="googleImportButton">Importar Google Sheets</button>
        <button type="button" id="createBackupButton">Criar backup</button>
        <select id="backupSelect" aria-label="Backups disponiveis"></select>
        <button type="button" id="restoreBackupButton">Restaurar backup</button>
      </div>
      <pre id="diagnosticsOutput" class="diagnostics-output"></pre>
      <div class="dialog-actions">
        <button type="submit">Fechar</button>
      </div>
    </form>
  </dialog>

  <script>
    window.COTACAO_CONFIG = ${JSON.stringify({ basePath: BASE_PATH, user })};
  </script>
  <script src="${BASE_PATH}/socket.io/socket.io.js"></script>
  <script src="${BASE_PATH}/product-similarity.js?v=20260828-similar-products"></script>
  <script src="${BASE_PATH}/app.js?v=20261223-leitura"></script>
  <script src="/miauw/widget.js?v=20260610-miauby-video" defer></script>
</body>
</html>`;
}

app.get(`${BASE_PATH}/health`, asyncRoute(async (_req, res) => {
  const [quote, auth, redisResult] = await Promise.all([
    pgPool.query(
      `SELECT id
         FROM cotacao_v2_quotes
        WHERE status = 'active'
        ORDER BY created_at ASC
        LIMIT 1`
    ).then((result) => result.rows[0] || null).catch(() => null),
    coreAuthHealth(),
    redis.ping().then(() => true).catch(() => false)
  ]);
  const readiness = readinessResult({
    quoteReady: Boolean(quote?.id),
    redisReady: redisResult,
    auth
  });
  res.status(readiness.status).json({
    ok: readiness.ok,
    service: 'cotacao-v2',
    quote_id: quote?.id || null,
    mysql_auth: false,
    mysql_auth_fallback: false,
    mysql_reachable: null,
    redis: { reachable: redisResult },
    auth
  });
}));

app.get(BASE_PATH, (req, res, next) => {
  if (req.originalUrl === BASE_PATH) {
    return res.redirect(`${BASE_PATH}/`);
  }
  return next();
});
app.get(`${BASE_PATH}/login`, asyncRoute(async (req, res) => {
  const user = await ensureSessionUser(req);
  if (user) {
    return res.redirect(`${BASE_PATH}/`);
  }
  return res.redirect('/');
}));
app.get(`${BASE_PATH}/login.php`, asyncRoute(async (req, res) => {
  const user = await ensureSessionUser(req);
  if (user) {
    return res.redirect(`${BASE_PATH}/`);
  }
  return res.redirect('/');
}));
app.post(`${BASE_PATH}/login.php`, asyncRoute(async (req, res) => {
  const expected = req.session.csrfToken;
  if (!expected || expected !== req.body.csrf_token) {
    return res.status(403).type('html').send(renderLogin(req, 'Sessao expirada. Recarregue e tente novamente.'));
  }
  const username = String(req.body.username || '').trim();
  const password = String(req.body.password || '');
  const waitSeconds = await loginWaitSeconds(req, username);
  if (waitSeconds > 0) {
    return res.status(429).type('html').send(renderLogin(req, `Muitas tentativas de login. Aguarde cerca de ${Math.max(1, Math.ceil(waitSeconds / 60))} minuto(s).`));
  }
  const user = await authenticate(username, password);
  if (!user) {
    await registerLoginFailure(req, username);
    return res.status(401).type('html').send(renderLogin(req, 'Usuario ou senha invalidos.'));
  }
  await clearLoginFailures(req, username);
  await new Promise((resolve, reject) => {
    req.session.regenerate((error) => {
      if (error) reject(error);
      else resolve();
    });
  });
  req.session.user = user;
  req.session.authenticationSource = 'direct';
  req.session.csrfToken = crypto.randomBytes(24).toString('hex');
  return res.redirect(`${BASE_PATH}/`);
}));
app.get(`${BASE_PATH}/logout.php`, (req, res) => {
  req.session.destroy(() => res.redirect('/'));
});
app.get(`${BASE_PATH}/index.php`, requireAuth, (_req, res) => res.redirect(`${BASE_PATH}/`));
app.get(`${BASE_PATH}/`, requireAuth, (req, res) => res.type('html').send(renderApp(req)));

function internalActor(body) {
  const userId = Number.parseInt(String(body?.usuario_id || body?.user_id || ''), 10);
  return {
    id: Number.isSafeInteger(userId) && userId > 0 ? userId : null,
    username: normalizeInternalText(body?.username || body?.usuario || 'Miauby', 80) || 'Miauby'
  };
}

function internalMoneyCell(value) {
  const number = typeof value === 'number'
    ? value
    : Number(String(value ?? '').replace(/\./g, '').replace(',', '.'));
  if (!Number.isFinite(number) || number <= 0) return '';
  return number.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function findDistributorColumnByName(columns, name) {
  const target = normalizeInternalSearch(name);
  if (!target) return null;
  return columns.find((column) => isDistributorColumn(column) && normalizeInternalSearch(column.label) === target) || null;
}

async function ensureInternalDistributorColumn(quoteId, supplierName, actor, client) {
  await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`cotacao_v2_events:${quoteId}`]);
  let columns = await visibleColumns(quoteId, client);
  let column = findDistributorColumnByName(columns, supplierName);
  if (column) {
    return { column, columns, created: false, eventId: null };
  }

  const distributors = columns.filter(isDistributorColumn);
  const anchorKey = distributors.length ? distributors[distributors.length - 1].key : '';
  column = await addDistributorColumn(quoteId, anchorKey, 'after', supplierName, client);
  columns = await visibleColumns(quoteId, client);
  const visibleColumn = columns.find((item) => item.key === column.key) || column;
  await logColumnAudit({
    quoteId,
    columnKey: visibleColumn.key,
    action: 'create_internal',
    after: visibleColumn,
    user: actor,
    clientId: INTERNAL_CLIENT_ID,
    db: client
  });
  const event = await appendEvent({
    quoteId,
    type: 'column_created',
    columnKey: visibleColumn.key,
    payload: { column: visibleColumn, columns, source: 'miauby_cotacao_rapida' },
    user: actor,
    clientId: INTERNAL_CLIENT_ID,
    db: client
  });
  return { column: visibleColumn, columns, created: true, eventId: Number(event.id) };
}

app.get(`${BASE_PATH}/api/internal/summary`, requireInternalToken, asyncRoute(async (_req, res) => {
  const sheet = await loadSheet();
  const counts = {
    total: sheet.rows.length,
    urgentes: 0,
    encomendas: 0,
    com_vencedor: 0,
    sem_vencedor: 0
  };
  for (const row of sheet.rows) {
    const winner = computeWinnerForRow(row, sheet.columns);
    if (hasUrgenteWord(row.values?.categoria || '')) counts.urgentes += 1;
    if (hasEncomendaWord(row.values?.categoria || '')) counts.encomendas += 1;
    if (winner && winner !== 'Sem vencedor') counts.com_vencedor += 1;
  }
  counts.sem_vencedor = Math.max(0, counts.total - counts.com_vencedor);
  const distributors = sheet.columns.filter(isDistributorColumn).map((column) => ({
    key: column.key,
    label: column.label
  }));
  const recent = [...sheet.rows]
    .sort((left, right) => new Date(right.updatedAt || 0).getTime() - new Date(left.updatedAt || 0).getTime())
    .slice(0, 8)
    .map((row) => ({
      rowId: row.id,
      position: row.position,
      ean: String(row.values?.ean ?? ''),
      produto: String(row.values?.produto ?? ''),
      quantidade: String(row.values?.quantidade ?? ''),
      categoria: String(row.values?.categoria ?? ''),
      ganhador: computeWinnerForRow(row, sheet.columns),
      updatedAt: row.updatedAt
    }));

  res.json({
    ok: true,
    source: 'postgres',
    quoteId: sheet.quote.id,
    quoteName: sheet.quote.name,
    counts,
    distributors,
    recent,
    lastEventId: sheet.lastEventId
  });
}));

app.get(`${BASE_PATH}/api/internal/encomenda-reminders/status`, requireInternalToken, asyncRoute(async (_req, res) => {
  res.json(await encomendaReminderStatusSummary());
}));

app.get(`${BASE_PATH}/api/internal/encomendas`, requireInternalToken, asyncRoute(async (req, res) => {
  const quote = await getOrCreateDefaultQuote();
  const limit = Math.max(1, Math.min(Number.parseInt(String(req.query.limit || '30'), 10) || 30, 100));
  const queryText = normalizeInternalText(req.query.q || req.query.query || '', 500);
  const requestedRowId = normalizeInternalText(req.query.row_id || '', 80);
  if (requestedRowId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestedRowId)) {
    return res.status(400).json({
      ok: false,
      error: 'Referencia de encomenda invalida.',
      code: 'invalid_encomenda_row_id'
    });
  }
  const parsedQuery = parseEncomendaReadQuery(queryText || 'encomendas?');
  const query = parsedQuery && requestedRowId ? { ...parsedQuery, rowId: requestedRowId } : parsedQuery;
  if (!query) {
    return res.status(400).json({
      ok: false,
      error: 'Consulta de encomenda nao reconhecida.',
      code: 'invalid_encomenda_read_query'
    });
  }
  const orderParam = normalizeInternalSearch(req.query.order || req.query.ordem || query.order || 'oldest');
  const order = ['newest', 'recent', 'recentes', 'desc', 'nova', 'novas'].includes(orderParam) ? 'newest' : 'oldest';
  const result = await pgPool.query(
    `SELECT r.id,
            r.position,
            r.values,
            r.created_at,
            r.updated_at,
            er.id AS reminder_id,
            er.status AS reminder_status,
            er.detected_at,
            er.remind_at,
            er.sent_at,
            er.resolved_at,
            er.canceled_at
       FROM cotacao_v2_rows r
       LEFT JOIN LATERAL (
         SELECT id, status, detected_at, remind_at, sent_at, resolved_at, canceled_at, updated_at, created_at
           FROM cotacao_v2_encomenda_reminders
          WHERE quote_id = r.quote_id
            AND row_id = r.id
          ORDER BY CASE
                     WHEN status IN ('pendente', 'erro', 'enviado', 'resolvido') THEN 0
                     ELSE 1
                   END,
                   updated_at DESC,
                   created_at DESC
          LIMIT 1
       ) er ON true
      WHERE r.quote_id = $1
        AND r.deleted_at IS NULL
      ORDER BY r.position ASC, r.id ASC`,
    [quote.id]
  );

  const items = [];
  const currentRowIds = new Set();
  const currentReminderIds = new Set();
  let itemsWithoutDetectedAt = 0;
  for (const row of result.rows) {
    const values = row.values || {};
    const context = encomendaContextFromValues(values);
    if (!context.hasEncomenda) continue;

    const parts = encomendaTextParts(values);
    const createdAt = encomendaCreatedAtForItem(row);
    if (!createdAt.exact) itemsWithoutDetectedAt += 1;
    const createdAtIso = isoDateOrNull(createdAt.value);
    const item = decorateEncomendaReadItem({
      rowId: String(row.id || ''),
      line: Number(row.position || 0),
      position: Number(row.position || 0),
      ean: context.rowValues.ean,
      produto: context.produto,
      quantidade: context.quantidade,
      categoria: context.categoria,
      textoCompleto: context.originalText,
      textoEncomenda: parts.text,
      antesEncomenda: parts.before,
      termoEncomenda: parts.term,
      depoisEncomenda: parts.after,
      observacaoEncomenda: context.observacaoEncomenda || parts.observation || '',
      campoEncomenda: parts.sourceField,
      createdAt: createdAtIso,
      createdAtBr: createdAt.value ? formatBrDateTime(createdAt.value) : '',
      createdAtSource: createdAt.source,
      createdAtExact: createdAt.exact,
      rowCreatedAt: isoDateOrNull(row.created_at),
      rowUpdatedAt: isoDateOrNull(row.updated_at),
      reminder: row.reminder_id ? {
        id: String(row.reminder_id || ''),
        status: String(row.reminder_status || ''),
        detectedAt: isoDateOrNull(row.detected_at),
        remindAt: isoDateOrNull(row.remind_at),
        sentAt: isoDateOrNull(row.sent_at),
        resolvedAt: isoDateOrNull(row.resolved_at),
        canceledAt: isoDateOrNull(row.canceled_at)
      } : null,
      historical: false,
      _sortAt: createdAtIso ? new Date(createdAtIso).getTime() : Number.MAX_SAFE_INTEGER
    });
    items.push(item);
    currentRowIds.add(item.rowId);
    if (item.reminder?.id) currentReminderIds.add(item.reminder.id);
  }

  let historicalItemsLoaded = 0;
  if (query.scope === 'history') {
    const historicalResult = await pgPool.query(
      `SELECT er.id AS reminder_id,
              er.row_id,
              er.status AS reminder_status,
              er.produto,
              er.quantidade,
              er.categoria,
              er.original_text,
              er.row_values,
              er.detected_at,
              er.remind_at,
              er.sent_at,
              er.resolved_at,
              er.canceled_at,
              r.position,
              r.created_at AS row_created_at,
              r.updated_at AS row_updated_at
         FROM cotacao_v2_encomenda_reminders er
         LEFT JOIN cotacao_v2_rows r
           ON r.quote_id = er.quote_id
          AND r.id = er.row_id
        WHERE er.quote_id = $1
        ORDER BY er.detected_at ASC, er.id ASC`,
      [quote.id]
    );

    for (const row of historicalResult.rows) {
      const reminderId = String(row.reminder_id || '');
      const rowId = String(row.row_id || '');
      if (currentReminderIds.has(reminderId) || currentRowIds.has(rowId)) continue;
      const values = row.row_values || {};
      const context = encomendaContextFromValues(values);
      const parts = encomendaTextParts(values);
      const createdAtIso = isoDateOrNull(row.detected_at || row.row_updated_at || row.row_created_at);
      items.push(decorateEncomendaReadItem({
        rowId,
        line: Number(row.position || 0),
        position: Number(row.position || 0),
        ean: context.rowValues.ean,
        produto: context.produto || String(row.produto || ''),
        quantidade: context.quantidade || String(row.quantidade || ''),
        categoria: context.categoria || String(row.categoria || ''),
        textoCompleto: context.originalText || String(row.original_text || ''),
        textoEncomenda: parts.text,
        antesEncomenda: parts.before,
        termoEncomenda: parts.term,
        depoisEncomenda: parts.after,
        observacaoEncomenda: context.observacaoEncomenda || parts.observation || '',
        campoEncomenda: parts.sourceField,
        createdAt: createdAtIso,
        createdAtBr: row.detected_at ? formatBrDateTime(row.detected_at) : '',
        createdAtSource: 'cotacao_v2_encomenda_reminders.detected_at',
        createdAtExact: Boolean(row.detected_at),
        rowCreatedAt: isoDateOrNull(row.row_created_at),
        rowUpdatedAt: isoDateOrNull(row.row_updated_at),
        reminder: {
          id: reminderId,
          status: String(row.reminder_status || ''),
          detectedAt: isoDateOrNull(row.detected_at),
          remindAt: isoDateOrNull(row.remind_at),
          sentAt: isoDateOrNull(row.sent_at),
          resolvedAt: isoDateOrNull(row.resolved_at),
          canceledAt: isoDateOrNull(row.canceled_at)
        },
        historical: true,
        _sortAt: createdAtIso ? new Date(createdAtIso).getTime() : Number.MAX_SAFE_INTEGER
      }));
      historicalItemsLoaded += 1;
    }
  }

  const filteredItems = filterEncomendaReadItems(items, query);
  filteredItems.sort((left, right) => {
    const time = order === 'newest' ? right._sortAt - left._sortAt : left._sortAt - right._sortAt;
    return time || left.position - right.position || left.rowId.localeCompare(right.rowId);
  });
  const limitedItems = filteredItems.slice(0, limit).map(({ _sortAt, ...item }) => item);

  return res.json({
    ok: true,
    source: 'cotacao-postgres',
    timezone: 'America/Sao_Paulo',
    quoteId: quote.id,
    quoteName: quote.name,
    order,
    limit,
    total: filteredItems.length,
    returned: limitedItems.length,
    filters: {
      scope: query.scope,
      status: query.status,
      requestedField: query.requestedField,
      phone: query.phone,
      terms: query.terms,
      label: query.label,
      rowId: requestedRowId
    },
    diagnostics: {
      itemsWithoutDetectedAt,
      historicalItemsLoaded,
      dateFallbackUsed: itemsWithoutDetectedAt > 0,
      fallbackMeaning: itemsWithoutDetectedAt > 0
        ? 'Algumas linhas nao tinham detected_at em cotacao_v2_encomenda_reminders; usei updated_at/created_at da linha como fallback.'
        : ''
    },
    items: limitedItems
  });
}));

app.get(`${BASE_PATH}/api/internal/search`, requireInternalToken, asyncRoute(async (req, res) => {
  const query = normalizeInternalText(req.query.q, 140);
  const terms = normalizeInternalSearch(query)
    .split(' ')
    .filter((term) => term.length >= 2)
    .slice(0, 5);
  const digitTerms = (query.match(/\d{4,14}/g) || []).slice(0, 3);
  const allTerms = [...new Set([...terms, ...digitTerms])];
  if (!allTerms.length) {
    return res.json({
      ok: true,
      items: [],
      message: 'Informe produto, EAN ou categoria para consultar a Cotacao.'
    });
  }

  const limit = Math.max(1, Math.min(Number.parseInt(String(req.query.limit || '8'), 10) || 8, 20));
  const sheet = await loadSheet();
  const items = [];
  for (const row of sheet.rows) {
    const fragments = [];
    for (const column of sheet.columns) {
      const value = String(row.values?.[column.key] ?? '').trim();
      if (value !== '') fragments.push(column.label, value);
    }
    fragments.push(String(row.position || ''));
    const haystack = normalizeInternalSearch(fragments.join(' '));
    const digits = fragments.join(' ').replace(/\D+/g, '');
    const matches = allTerms.every((term) => {
      const normalized = normalizeInternalSearch(term);
      if (/^\d+$/.test(term)) {
        return digits.includes(term.replace(/\D+/g, '')) || haystack.includes(normalized);
      }
      return normalized !== '' && haystack.includes(normalized);
    });
    if (!matches) continue;

    items.push({
      rowId: row.id,
      position: row.position,
      ean: String(row.values?.ean ?? ''),
      produto: String(row.values?.produto ?? ''),
      quantidade: String(row.values?.quantidade ?? ''),
      categoria: String(row.values?.categoria ?? ''),
      ganhador: computeWinnerForRow(row, sheet.columns),
      updatedAt: row.updatedAt
    });
    if (items.length >= limit) break;
  }

  return res.json({ ok: true, query, items, total: items.length, quoteId: sheet.quote.id });
}));

async function falteiroCategoriesForQuote(quoteId, db = pgPool) {
  const result = await db.query(
    `SELECT category
       FROM (
         SELECT values->>'categoria' AS category
           FROM cotacao_v2_rows
          WHERE quote_id = $1
            AND deleted_at IS NULL
            AND btrim(COALESCE(values->>'produto', '')) <> ''
            AND btrim(COALESCE(values->>'categoria', '')) <> ''
         UNION ALL
         SELECT value AS category
           FROM cotacao_v2_rules
          WHERE quote_id = $1
            AND column_key = 'categoria'
            AND btrim(COALESCE(value, '')) <> ''
       ) available_categories`,
    [quoteId]
  );
  return sanitizeFalteiroCategories(result.rows.map((row) => row.category));
}

async function falteiroKnownProductsForQuote(quoteId, db = pgPool) {
  const result = await db.query(
    `SELECT DISTINCT btrim(values->>'produto') AS product
       FROM cotacao_v2_rows
      WHERE quote_id = $1
        AND deleted_at IS NULL
        AND btrim(COALESCE(values->>'produto', '')) <> ''
      ORDER BY product ASC
      LIMIT 2000`,
    [quoteId]
  );
  return result.rows.map((row) => normalizeInternalText(row.product, 220)).filter(Boolean);
}

app.post(`${BASE_PATH}/api/internal/falteiro/commands`, requireInternalToken, asyncRoute(async (req, res) => {
  const rawMessage = normalizeInternalMultilineText(req.body?.message, 1600);
  const preflight = parseFalteiroCommands(rawMessage);
  if (!preflight) {
    return res.json({ ok: true, matched: false });
  }

  const requestId = normalizeInternalText(req.body?.request_id, 160);
  if (!requestId) {
    return res.status(422).json({ ok: false, matched: true, error: 'Identificador idempotente ausente.' });
  }
  const requestedSource = normalizeInternalSearch(req.body?.source);
  const source = requestedSource === 'whatsapp' ? 'whatsapp' : 'interno';
  const actor = internalActor(req.body);
  const quote = await getOrCreateDefaultQuote();
  const [categories, knownProducts] = await Promise.all([
    falteiroCategoriesForQuote(quote.id),
    falteiroKnownProductsForQuote(quote.id),
  ]);
  const parsed = parseFalteiroCommands(rawMessage, { categories, knownProducts });
  if (!parsed) {
    return res.json({ ok: true, matched: false });
  }
  const invalidItemIndex = parsed.items.findIndex((item) => item.error);
  const invalidItem = invalidItemIndex >= 0 ? parsed.items[invalidItemIndex] : null;
  if (parsed.error === 'too_many_items') {
    return res.status(422).json({
      ok: false,
      matched: true,
      code: 'too_many_items',
      error: `Envie no maximo ${MAX_FALTEIRO_BATCH_ITEMS} itens por mensagem. Nenhum item foi gravado.`,
      detected_count: parsed.detectedCount,
      max_items: MAX_FALTEIRO_BATCH_ITEMS,
    });
  }
  if (invalidItem?.error === 'missing_product') {
    return res.status(422).json({ ok: false, matched: true, error: 'Informe o produto que deve entrar no Falteiro.' });
  }
  if (invalidItem?.error === 'product_too_long') {
    return res.status(422).json({ ok: false, matched: true, error: 'O nome do produto e longo demais.' });
  }
  if (invalidItem?.error === 'category_not_found' || invalidItem?.error === 'category_ambiguous') {
    const categoryHint = normalizeInternalText(invalidItem.categoryHint, 160) || 'categoria informada';
    const available = categories.slice(0, 8).join(', ');
    const more = categories.length > 8 ? ` e mais ${categories.length - 8}` : '';
    const options = available ? `${available}${more}` : 'nenhuma categoria cadastrada';
    const itemLabel = parsed.detectedCount > 1 ? ` no item ${invalidItemIndex + 1}` : '';
    const error = invalidItem.error === 'category_ambiguous'
      ? `A categoria "${categoryHint}"${itemLabel} ficou ambigua. Categorias disponiveis: ${options}. Envie novamente com o nome exato.`
      : `Nao encontrei a categoria "${categoryHint}"${itemLabel} no Falteiro. Categorias disponiveis: ${options}. Envie novamente com uma categoria cadastrada.`;
    return res.status(422).json({
      ok: false,
      matched: true,
      code: invalidItem.error,
      error,
      category_hint: categoryHint,
      item_index: invalidItemIndex,
      available_categories: categories,
    });
  }
  const client = await pgPool.connect();
  let results = [];
  let event = null;
  let updatedCells = [];
  let replayed = false;

  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`cotacao_v2_falteiro:${quote.id}`]);
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`cotacao_v2_events:${quote.id}`]);

    const previous = await client.query(
      `SELECT command.row_id AS "rowId",
              command.product,
              COALESCE(command.category, '') AS category,
              command.event_id AS "eventId",
              command.created_at AS "createdAt",
              command.item_index AS "itemIndex",
              row_data.position
         FROM cotacao_v2_miauby_falteiro_commands command
         LEFT JOIN cotacao_v2_rows row_data ON row_data.id = command.row_id
        WHERE command.source = $1
          AND command.request_id = $2
        ORDER BY command.item_index ASC, command.id ASC`,
      [source, requestId]
    );

    if (previous.rows.length) {
      replayed = true;
      results = previous.rows.map((stored) => ({
        rowId: String(stored.rowId || ''),
        line: Number(stored.position || 0),
        product: String(stored.product || ''),
        category: String(stored.category || ''),
        eventId: Number(stored.eventId || 0),
        itemIndex: Number(stored.itemIndex || 0),
        createdAt: stored.createdAt
      }));
      await client.query('COMMIT');
    } else {
      const available = await client.query(
        `SELECT id, position, values, version, updated_at
           FROM cotacao_v2_rows
           WHERE quote_id = $1
             AND deleted_at IS NULL
             AND btrim(COALESCE(values->>'produto', '')) = ''
             AND NOT EXISTS (
               SELECT 1
                 FROM jsonb_each_text(COALESCE(values, '{}'::jsonb)) AS entry(key, value)
                WHERE btrim(COALESCE(entry.value, '')) <> ''
             )
           ORDER BY position ASC, id ASC
           LIMIT $2
           FOR UPDATE`,
        [quote.id, parsed.detectedCount]
      );
      if (available.rows.length < parsed.detectedCount) {
        await client.query('ROLLBACK');
        return res.status(409).json({
          ok: false,
          matched: true,
          code: 'insufficient_empty_rows',
          error: `O Falteiro tem ${available.rows.length} linha(s) vazia(s), mas a mensagem possui ${parsed.detectedCount} item(ns). Libere mais linhas e tente novamente.`,
          detected_count: parsed.detectedCount,
          available_rows: available.rows.length,
        });
      }

      for (let itemIndex = 0; itemIndex < parsed.items.length; itemIndex += 1) {
        const parsedItem = parsed.items[itemIndex];
        let row = available.rows[itemIndex];
        const changes = [
          { columnKey: 'produto', value: parsedItem.product },
          { columnKey: 'categoria', value: parsedItem.category }
        ];
        for (const change of changes) {
          const previousValue = String(row.values?.[change.columnKey] ?? '');
          const updated = await client.query(
            `UPDATE cotacao_v2_rows
                SET values = jsonb_set(COALESCE(values, '{}'::jsonb), ARRAY[$2], to_jsonb($3::text), true),
                    version = version + 1,
                    updated_at = now()
              WHERE id = $1
                AND quote_id = $4
              RETURNING id, position, values, version, updated_at`,
            [row.id, change.columnKey, change.value, quote.id]
          );
          row = updated.rows[0];
          updatedCells.push({
            rowId: row.id,
            columnKey: change.columnKey,
            value: change.value,
            previousValue,
            expectedValue: '',
            overwroteRemote: false,
            version: Number(row.version),
            updatedAt: row.updated_at
          });
        }
        results.push({
          rowId: row.id,
          line: Number(row.position),
          product: parsedItem.product,
          category: parsedItem.category,
          itemIndex,
          createdAt: row.updated_at,
        });
      }

      event = await appendEvent({
        quoteId: quote.id,
        type: 'cells_batch_updated',
        payload: {
           cells: updatedCells,
           source: 'miauby_falteiro',
           requestId,
           trigger: parsed.trigger,
           detectedCount: parsed.detectedCount,
           createdCount: results.length,
           items: results.map((item) => ({ rowId: item.rowId, line: item.line, product: item.product, category: item.category }))
         },
        user: actor,
        clientId: INTERNAL_CLIENT_ID,
        db: client
      });
      if (results.length !== parsed.detectedCount) {
        throw new Error(`Falteiro batch count mismatch: detected=${parsed.detectedCount} created=${results.length}`);
      }
      for (const result of results) {
        await client.query(
          `INSERT INTO cotacao_v2_miauby_falteiro_commands
            (source, request_id, quote_id, row_id, event_id, raw_message, trigger_word, product, category, actor_user_id, actor_username, item_index)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NULLIF($9, ''), $10, $11, $12)`,
          [
            source,
            requestId,
            quote.id,
            result.rowId,
            Number(event.id),
            rawMessage,
            parsed.trigger,
            result.product,
            result.category,
            actor.id,
            actor.username,
            result.itemIndex,
          ]
        );
        result.eventId = Number(event.id);
        result.createdAt = event.created_at;
      }
      await client.query('COMMIT');
    }
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }

  if (!replayed) {
    io.to(`quote:${quote.id}`).emit('cells:update', {
      cells: updatedCells,
      eventId: Number(event.id),
      user: userPublic({ ...actor, role: 'user' }),
      clientId: INTERNAL_CLIENT_ID
    });
    await syncEncomendaRemindersForRows(quote.id, results.map((result) => result.rowId), {
      user: actor,
      clientId: INTERNAL_CLIENT_ID,
      source: 'miauby_falteiro'
    });
  }

  return res.json({
    ok: true,
    matched: true,
    replayed,
    item: results[0] || null,
    items: results,
    detected_count: parsed.detectedCount,
    created_count: results.length,
    confirmation: results.length === 1
      ? formatFalteiroConfirmation(results[0])
      : formatFalteiroBatchConfirmation(results)
  });
}));

app.post(`${BASE_PATH}/api/internal/encomendas`, requireInternalToken, asyncRoute(async (req, res) => {
  const produto = normalizeInternalText(req.body?.produto, 220);
  const quantidade = normalizeInternalText(req.body?.quantidade, 80) || '1';
  const responsavel = normalizeInternalText(req.body?.responsavel, 70);
  const telefone = normalizeInternalText(req.body?.telefone, 32);
  const observacao = normalizeInternalText(req.body?.observacao, 700);
  const categoriaExtra = normalizeInternalText(req.body?.categoria_extra, 600);
  const categoriaInformada = normalizeInternalText(req.body?.categoria, 900);
  const requestId = normalizeInternalText(req.body?.request_id || req.body?.idempotency_key, 160);
  const requestedSource = normalizeInternalSearch(req.body?.source);
  const source = requestedSource === 'whatsapp' ? 'whatsapp' : 'interno';
  if (!produto) {
    return res.status(422).json({ ok: false, error: 'Informe o produto da encomenda.' });
  }
  if (!requestId) {
    return res.status(422).json({ ok: false, error: 'Identificador idempotente ausente.' });
  }

  const requestedActor = internalActor(req.body);
  if (!requestedActor.id) {
    return res.status(403).json({ ok: false, error: 'Usuario responsavel pela acao nao identificado.' });
  }
  const actorResult = await corePgPool.query(
    `SELECT id::text, username, role, active
       FROM core_users
      WHERE id = $1 AND active = true
      LIMIT 1`,
    [requestedActor.id]
  );
  const actorRow = actorResult.rows[0];
  if (!actorRow) {
    return res.status(403).json({ ok: false, error: 'Usuario inativo ou inexistente.' });
  }
  const actor = userPublic({ ...actorRow, id: Number(actorRow.id) });
  if (!await canAccessModule(actor, 'cotacao')) {
    return res.status(403).json({ ok: false, error: 'Usuario sem acesso a Cotacao.' });
  }

  const quote = await getOrCreateDefaultQuote();
  const rowValues = buildEncomendaRowValues({
    produto,
    categoria: categoriaInformada,
    quantidade,
    responsavel,
    telefone,
    categoriaExtra: [categoriaExtra, observacao].filter(Boolean).join(' | '),
  });
  const categoria = rowValues.categoria;
  const client = await pgPool.connect();
  let row = null;
  let event = null;
  let updatedCells = [];
  let replayed = false;

  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`cotacao_v2_encomenda:${quote.id}`]);
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`cotacao_v2_events:${quote.id}`]);
    const previous = await client.query(
      `SELECT command.row_id AS "rowId",
              command.event_id AS "eventId",
              command.product,
              COALESCE(command.customer_name, '') AS "customerName",
              COALESCE(command.phone, '') AS phone,
              command.category,
              COALESCE(command.note, '') AS note,
              command.actor_user_id AS "actorUserId",
              command.created_at AS "createdAt",
              row_data.position,
              row_data.values,
              row_data.version,
              row_data.updated_at AS "updatedAt",
              row_data.deleted_at AS "deletedAt"
         FROM cotacao_v2_miauby_encomenda_commands command
         LEFT JOIN cotacao_v2_rows row_data ON row_data.id = command.row_id
        WHERE command.source = $1 AND command.request_id = $2
        LIMIT 1`,
      [source, requestId]
    );

    if (previous.rows[0]) {
      replayed = true;
      const stored = previous.rows[0];
      if (!stored.rowId || stored.deletedAt) {
        await client.query('ROLLBACK');
        return res.status(409).json({ ok: false, error: 'A encomenda original desta confirmacao nao esta mais disponivel.' });
      }
      if (stored.product !== produto
          || stored.customerName !== responsavel
          || stored.phone !== telefone
          || stored.category !== categoria
          || stored.note !== observacao
          || Number(stored.actorUserId) !== Number(actor.id)) {
        await client.query('ROLLBACK');
        return res.status(409).json({ ok: false, error: 'Identificador idempotente ja usado com outra encomenda.' });
      }
      row = {
        id: stored.rowId,
        position: Number(stored.position || 0),
        values: stored.values || rowValues,
        version: Number(stored.version || 1),
        updatedAt: stored.updatedAt,
      };
      event = { id: Number(stored.eventId || 0), created_at: stored.createdAt };
      await client.query('COMMIT');
    } else {
      const available = await client.query(
        `SELECT id, position, values, version, updated_at
           FROM cotacao_v2_rows
          WHERE quote_id = $1
            AND deleted_at IS NULL
            AND btrim(COALESCE(values->>'produto', '')) = ''
            AND NOT EXISTS (
              SELECT 1
                FROM jsonb_each_text(COALESCE(values, '{}'::jsonb)) AS entry(key, value)
               WHERE btrim(COALESCE(entry.value, '')) <> ''
            )
          ORDER BY position ASC, id ASC
          LIMIT 1
          FOR UPDATE`,
        [quote.id]
      );
      if (!available.rows[0]) {
        await client.query('ROLLBACK');
        return res.status(409).json({
          ok: false,
          code: 'no_empty_row',
          error: 'A Cotacao nao possui linha totalmente vazia. Libere uma linha e tente novamente.',
        });
      }

      row = available.rows[0];
      for (const [columnKey, value] of Object.entries(rowValues)) {
        const previousValue = String(row.values?.[columnKey] ?? '');
        const updated = await client.query(
          `UPDATE cotacao_v2_rows
              SET values = jsonb_set(COALESCE(values, '{}'::jsonb), ARRAY[$2], to_jsonb($3::text), true),
                  version = version + 1,
                  updated_at = now()
            WHERE id = $1
              AND quote_id = $4
            RETURNING id, position, values, version, updated_at`,
          [row.id, columnKey, value, quote.id]
        );
        row = updated.rows[0];
        updatedCells.push({
          rowId: row.id,
          columnKey,
          value,
          previousValue,
          expectedValue: '',
          overwroteRemote: false,
          version: Number(row.version),
          updatedAt: row.updated_at,
        });
      }
      row = {
        id: row.id,
        position: Number(row.position),
        values: row.values || {},
        version: Number(row.version),
        updatedAt: row.updated_at,
      };
      event = await appendEvent({
        quoteId: quote.id,
        type: 'cells_batch_updated',
        payload: {
          cells: updatedCells,
          source: 'miauby_encomenda',
          requestId,
          rowId: row.id,
          line: row.position,
          produto,
          quantidade,
          responsavel,
          telefone,
          observacao
        },
        user: actor,
        clientId: INTERNAL_CLIENT_ID,
        db: client,
      });
      await client.query(
        `INSERT INTO cotacao_v2_miauby_encomenda_commands
          (source, request_id, quote_id, row_id, event_id, product, customer_name, phone, category, note, actor_user_id, actor_username)
         VALUES ($1, $2, $3, $4, $5, $6, NULLIF($7, ''), NULLIF($8, ''), $9, NULLIF($10, ''), $11, $12)`,
        [source, requestId, quote.id, row.id, Number(event.id), produto, responsavel, telefone, categoria, observacao, actor.id, actor.username]
      );
      await client.query('COMMIT');
    }
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }

  const rows = [row];
  if (!replayed) {
    io.to(`quote:${quote.id}`).emit('cells:update', {
      cells: updatedCells,
      eventId: Number(event.id),
      user: userPublic({ ...actor, role: 'user' }),
      clientId: INTERNAL_CLIENT_ID,
    });
  }
  await syncEncomendaRemindersForRows(quote.id, [row.id], {
    user: actor,
    clientId: INTERNAL_CLIENT_ID,
    source: 'miauby_encomenda',
    preserveCanceled: replayed,
  });

  return res.json({
    ok: true,
    replayed,
    item: {
      id: row?.id || '',
      rowId: row?.id || '',
      position: row?.position || 0,
      produto,
      quantidade,
      responsavel,
      telefone,
      categoria,
      status: 'aberta',
      registrada_em: event.created_at,
      observacao
    },
    rows,
    eventId: Number(event.id)
  });
}));

async function internalRowsReplay(client, quoteId, operation, body, actor, input) {
  const requestId = String(body?.request_id || body?.idempotency_key || '').trim();
  if (requestId.length > 160) {
    const error = new Error('Identificador idempotente excede 160 caracteres.');
    error.status = 422;
    throw error;
  }
  if (!requestId || !actor.id) return { idempotency: null, previous: null };
  const source = body?.source === 'whatsapp' ? 'whatsapp' : 'interno';
  const digest = (value) => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
  const idempotency = {
    key: digest([quoteId, operation, source, actor.id, requestId]),
    input: digest(input)
  };
  await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`cotacao_v2_events:${quoteId}`]);
  const result = await client.query(
    `SELECT id, created_at, payload FROM cotacao_v2_events
     WHERE quote_id = $1 AND type = 'rows_added' AND payload->>'source' = $2
       AND payload->'idempotency'->>'key' = $3
     ORDER BY id ASC LIMIT 1`,
    [quoteId, operation, idempotency.key]
  );
  const previous = result.rows[0] || null;
  if (previous && previous.payload.idempotency.input !== idempotency.input) {
    const error = new Error('Identificador idempotente ja usado com outro conteudo.');
    error.status = 409;
    throw error;
  }
  return { idempotency, previous };
}

app.post(`${BASE_PATH}/api/internal/urgentes`, requireInternalToken, asyncRoute(async (req, res) => {
  const produto = normalizeInternalText(req.body?.produto, 220);
  const categoria = normalizeInternalText(req.body?.categoria || 'urgente geral', 120) || 'urgente geral';
  const observacao = normalizeInternalText(req.body?.observacao, 180);
  if (!produto) {
    return res.status(422).json({ ok: false, error: 'Informe o produto urgente.' });
  }

  const quote = await getOrCreateDefaultQuote();
  const rowValues = {
    produto,
    quantidade: '1',
    categoria
  };
  const actor = internalActor(req.body);
  const { rows, event, replayed } = await withTransaction(pgPool, async (client) => {
    const { idempotency, previous } = await internalRowsReplay(
      client, quote.id, 'miauby_urgente', req.body, actor, { produto, categoria, observacao }
    );
    if (previous) return { rows: previous.payload.rows, event: previous, replayed: true };
    const rows = await addRowsInTransaction(client, quote.id, 1, [rowValues]);
    const event = await appendEvent({
      quoteId: quote.id,
      type: 'rows_added',
      payload: {
        rows,
        source: 'miauby_urgente',
        ...(idempotency ? { idempotency } : {}),
        produto,
        observacao
      },
      user: actor,
      clientId: INTERNAL_CLIENT_ID,
      db: client
    });
    return { rows, event, replayed: false };
  });
  if (!replayed) {
    io.to(`quote:${quote.id}`).emit('rows:added', { rows, eventId: Number(event.id), clientId: INTERNAL_CLIENT_ID });
    await syncEncomendaRemindersForRows(quote.id, rows.map((row) => row.id), {
      user: actor,
      clientId: INTERNAL_CLIENT_ID,
      source: 'miauby_urgente'
    });
  }

  return res.json({
    ok: true,
    replayed,
    item: {
      id: rows[0]?.id || '',
      rowId: rows[0]?.id || '',
      position: rows[0]?.position || 0,
      produto,
      categoria,
      status: 'aberta',
      registrada_em: event.created_at,
      observacao
    },
    rows,
    eventId: Number(event.id)
  });
}));

app.post(`${BASE_PATH}/api/internal/cotacoes-rapidas`, requireInternalToken, asyncRoute(async (req, res) => {
  const fornecedor = normalizeInternalText(req.body?.fornecedor, 60);
  const items = Array.isArray(req.body?.itens) ? req.body.itens : [];
  if (!fornecedor) {
    return res.status(422).json({ ok: false, error: 'Informe a distribuidora da cotacao rapida.' });
  }
  if (!items.length) {
    return res.status(422).json({ ok: false, error: 'Informe ao menos um item da cotacao rapida.' });
  }
  if (items.length > 30) {
    return res.status(422).json({ ok: false, error: 'Envie no maximo 30 itens por cotacao rapida.' });
  }

  const normalizedItems = items.map((item) => ({
    produto: normalizeInternalText(item?.produto, 180),
    categoria: normalizeInternalText(item?.categoria || 'cotacao rapida', 100) || 'cotacao rapida',
    price: internalMoneyCell(item?.preco)
  }));
  if (normalizedItems.some((item) => !item.produto)) {
    return res.status(422).json({ ok: false, error: 'Informe um produto valido em cada item da cotacao rapida.' });
  }

  const quote = await getOrCreateDefaultQuote();
  const actor = internalActor(req.body);
  const { ensured, rows, event, replayed } = await withTransaction(pgPool, async (client) => {
    const { idempotency, previous } = await internalRowsReplay(
      client, quote.id, 'miauby_cotacao_rapida', req.body, actor, { fornecedor, items: normalizedItems }
    );
    if (previous) return { ensured: previous.payload.distributor, rows: previous.payload.rows, event: previous, replayed: true };
    const ensured = await ensureInternalDistributorColumn(quote.id, fornecedor, actor, client);
    const rowValues = normalizedItems.map(({ produto, categoria, price }) => {
      const values = { produto, quantidade: '1', categoria };
      if (price) values[ensured.column.key] = price;
      return values;
    });
    const rows = await addRowsInTransaction(client, quote.id, rowValues.length, rowValues);
    const event = await appendEvent({
      quoteId: quote.id,
      type: 'rows_added',
      payload: {
        rows,
        source: 'miauby_cotacao_rapida',
        ...(idempotency ? { idempotency, distributor: ensured } : {}),
        fornecedor,
        columnKey: ensured.column.key
      },
      user: actor,
      clientId: INTERNAL_CLIENT_ID,
      db: client
    });
    return { ensured, rows, event, replayed: false };
  });
  if (!replayed && ensured.created) {
    io.to(`quote:${quote.id}`).emit('columns:changed', {
      type: 'column_created',
      column: ensured.column,
      columns: ensured.columns,
      eventId: ensured.eventId,
      clientId: INTERNAL_CLIENT_ID
    });
  }
  if (!replayed) {
    io.to(`quote:${quote.id}`).emit('rows:added', { rows, eventId: Number(event.id), clientId: INTERNAL_CLIENT_ID });
    await syncEncomendaRemindersForRows(quote.id, rows.map((row) => row.id), {
      user: actor,
      clientId: INTERNAL_CLIENT_ID,
      source: 'miauby_cotacao_rapida'
    });
  }

  return res.json({
    ok: true,
    replayed,
    fornecedor,
    fornecedor_coluna: ensured.column,
    coluna_criada: ensured.created,
    columnEventId: ensured.eventId,
    itens: rows.map((row, index) => ({
      id: row.id,
      rowId: row.id,
      position: row.position,
      produto: String(row.values?.produto || ''),
      preco: row.values?.[ensured.column.key] || '',
      categoria: String(row.values?.categoria || ''),
      source_index: index
    })),
    rows,
    eventId: Number(event.id)
  });
}));

app.get(`${BASE_PATH}/api/session`, asyncRoute(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const user = await ensureSessionUser(req, { allowIdentityChange: false });
  if (!user) return res.status(401).json({ ok: false, error: 'Login necessario.' });
  return res.json({
    ok: true,
    userId: user.id,
    csrfValid: Boolean(req.session.csrfToken) && req.get('X-CSRF-Token') === req.session.csrfToken
  });
}));

app.get(`${BASE_PATH}/api/bootstrap`, requireApiAuth, asyncRoute(async (req, res) => {
  const sheet = await loadSheet();
  const presence = await activePresence(sheet.quote.id);
  res.json({ ok: true, ...sheet, presence, user: userPublic(req.session.user) });
}));

app.get(`${BASE_PATH}/api/events`, requireApiAuth, asyncRoute(async (req, res) => {
  const quote = await getOrCreateDefaultQuote();
  const after = parseEventCursor(req.query.after);
  if (after === null) {
    const latest = await pgPool.query(
      'SELECT COALESCE(MAX(id), 0)::bigint AS id FROM cotacao_v2_events WHERE quote_id = $1',
      [quote.id]
    );
    return res.json({
      ok: true,
      events: [],
      latestEventId: Number(latest.rows[0]?.id || 0),
      pendingEvents: 0,
      requiresSnapshot: true,
      reason: 'invalid_cursor'
    });
  }
  const delta = await loadEventDelta(quote.id, after);
  return res.json({
    ok: true,
    quoteId: quote.id,
    after,
    limit: DELTA_EVENT_LIMIT,
    ...delta
  });
}));

app.get(`${BASE_PATH}/api/cells/:rowId/:columnKey/history`, requireApiAuth, asyncRoute(async (req, res) => {
  const quote = await getOrCreateDefaultQuote();
  const rowId = String(req.params.rowId || '');
  const columnKey = String(req.params.columnKey || '');
  const column = await findColumnByKey(quote.id, columnKey, { visibleOnly: true });
  if (!isUuid(rowId) || !column) {
    return res.status(422).json({ ok: false, error: 'Celula invalida.' });
  }
  const rowInfo = await pgPool.query(
    `SELECT id, position
     FROM cotacao_v2_rows
     WHERE quote_id = $1
       AND id = $2
       AND deleted_at IS NULL
     LIMIT 1`,
    [quote.id, rowId]
  );
  const row = rowInfo.rows[0];
  if (!row) {
    return res.status(404).json({ ok: false, error: 'Linha nao encontrada.' });
  }
  const events = await pgPool.query(
    `SELECT id, type, payload, username, created_at
     FROM cotacao_v2_events
     WHERE quote_id = $1
       AND (
         (type = 'cell_updated' AND row_id = $2 AND column_key = $3)
         OR (
           type = 'cells_batch_updated'
           AND jsonb_typeof(payload->'cells') = 'array'
           AND EXISTS (
             SELECT 1
             FROM jsonb_array_elements(payload->'cells') AS cell
             WHERE cell->>'rowId' = $4
               AND cell->>'columnKey' = $3
           )
         )
         OR (
           type IN (
             'encomenda_reminder_created',
             'encomenda_reminder_updated',
             'encomenda_reminder_canceled',
             'encomenda_reminder_sent',
             'encomenda_reminder_error'
           )
           AND row_id = $2
         )
       )
     ORDER BY id DESC
     LIMIT 50`,
    [quote.id, rowId, columnKey, rowId]
  );
  const history = events.rows.map((event) => {
    const payload = event.payload || {};
    const cell = event.type === 'cells_batch_updated'
      ? (Array.isArray(payload.cells) ? payload.cells.find((item) => item?.rowId === rowId && item?.columnKey === columnKey) : null)
      : payload;
    if (String(event.type || '').startsWith('encomenda_reminder_')) {
      return {
        eventId: Number(event.id),
        type: event.type,
        username: event.username || 'Miauby Whats',
        createdAt: event.created_at,
        previousValue: 'Evento',
        value: String(payload.summary || payload.status || 'Lembrete de encomenda atualizado.'),
        expectedValue: null,
        overwroteRemote: false,
        restorable: false
      };
    }
    if (!cell) return null;
    return {
      eventId: Number(event.id),
      type: event.type,
      username: event.username || '',
      createdAt: event.created_at,
      previousValue: String(cell.previousValue ?? ''),
      value: String(cell.value ?? ''),
      expectedValue: Object.hasOwn(cell, 'expectedValue') ? String(cell.expectedValue ?? '') : null,
      overwroteRemote: cell.overwroteRemote === true
    };
  }).filter(Boolean);
  return res.json({
    ok: true,
    rowId,
    rowNumber: Number(row.position),
    columnKey,
    columnLabel: column.label,
    canRestore: !isComputedColumn(column),
    history
  });
}));

app.post(`${BASE_PATH}/api/rows`, requireApiAuth, verifyCsrf, asyncRoute(async (req, res) => {
  if (req.body.rows !== undefined && !Array.isArray(req.body.rows)) {
    return res.status(422).json({ ok: false, error: 'Informe uma lista de linhas valida.' });
  }
  const valuesList = Array.isArray(req.body.rows) ? req.body.rows : [];
  const requestedCount = req.body.count === undefined ? valuesList.length || 1 : req.body.count;
  const count = typeof requestedCount === 'number' || typeof requestedCount === 'string' ? Number(requestedCount) : NaN;
  if (!Number.isInteger(count) || count < 1 || count > 200 || valuesList.length > count) {
    return res.status(422).json({ ok: false, error: 'Informe de 1 a 200 linhas, sem exceder a quantidade solicitada.' });
  }
  const quote = await getOrCreateDefaultQuote();
  const clientId = String(req.body.clientId || '');
  const { rows, event } = await withTransaction(pgPool, async (client) => {
    const insertedRows = await addRowsInTransaction(
      client,
      quote.id,
      count,
      valuesList
    );
    const insertedEvent = await appendEvent({
      quoteId: quote.id,
      type: 'rows_added',
      payload: { rows: insertedRows },
      user: req.session.user,
      clientId,
      db: client
    });
    return { rows: insertedRows, event: insertedEvent };
  });
  io.to(`quote:${quote.id}`).emit('rows:added', { rows, eventId: Number(event.id), clientId });
  await syncEncomendaRemindersForRows(quote.id, rows.map((row) => row.id), {
    user: req.session.user,
    clientId,
    source: 'rows_added'
  });
  res.json({ ok: true, rows, eventId: Number(event.id) });
}));

app.post(`${BASE_PATH}/api/rows/insert`, requireApiAuth, verifyCsrf, asyncRoute(async (req, res) => {
  const requestedCount = req.body.count === undefined ? 1 : req.body.count;
  const count = typeof requestedCount === 'number' || typeof requestedCount === 'string' ? Number(requestedCount) : NaN;
  if (!Number.isInteger(count) || count < 1 || count > 50) {
    return res.status(422).json({ ok: false, error: 'Informe de 1 a 50 linhas para inserir.' });
  }
  const clientId = String(req.body.clientId || '');
  const anchorRowId = String(req.body.anchorRowId || '');
  if (!isUuid(anchorRowId)) {
    return res.status(422).json({ ok: false, error: 'Linha de referencia invalida.' });
  }
  const placement = String(req.body.placement || 'below') === 'above' ? 'above' : 'below';
  const quote = await getOrCreateDefaultQuote();
  const { result, event } = await withTransaction(pgPool, async (client) => {
    const insertedResult = await insertRowsAtInTransaction(
      client,
      quote.id,
      anchorRowId,
      placement,
      count
    );
    if (insertedResult.anchorMissing) return { result: insertedResult, event: null };
    const insertedEvent = await appendEvent({
      quoteId: quote.id,
      type: 'rows_inserted',
      payload: {
        rows: insertedResult.rows,
        positions: insertedResult.positions,
        anchorRowId,
        placement
      },
      user: req.session.user,
      clientId,
      db: client
    });
    return { result: insertedResult, event: insertedEvent };
  });
  if (result.anchorMissing) {
    return res.status(404).json({ ok: false, error: 'Linha de referencia nao encontrada.' });
  }
  io.to(`quote:${quote.id}`).emit('rows:added', {
    rows: result.rows,
    positions: result.positions,
    eventId: Number(event.id),
    clientId,
    mode: 'insert'
  });
  res.json({ ok: true, rows: result.rows, positions: result.positions, eventId: Number(event.id) });
}));

app.delete(`${BASE_PATH}/api/rows/:id`, requireApiAuth, verifyCsrf, asyncRoute(async (req, res) => {
  const quote = await getOrCreateDefaultQuote();
  const rowId = String(req.params.id || '');
  const clientId = String(req.body?.clientId || '');
  const { deleted, event } = await withTransaction(pgPool, async (client) => {
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`cotacao_v2_events:${quote.id}`]);
    const deletedResult = await client.query(
      `UPDATE cotacao_v2_rows
       SET deleted_at = now(), updated_at = now()
       WHERE id = $1
         AND quote_id = $2
         AND deleted_at IS NULL
       RETURNING id`,
      [rowId, quote.id]
    );
    if (!deletedResult.rows[0]) return { deleted: false, event: null };
    const deletedEvent = await appendEvent({
      quoteId: quote.id,
      type: 'row_deleted',
      rowId,
      payload: { rowId },
      user: req.session.user,
      clientId,
      db: client
    });
    return { deleted: true, event: deletedEvent };
  });
  if (!deleted) {
    return res.status(404).json({ ok: false, error: 'Linha nao encontrada.' });
  }
  io.to(`quote:${quote.id}`).emit('row:deleted', { rowId, eventId: Number(event.id), clientId });
  await syncEncomendaRemindersForRows(quote.id, [rowId], {
    user: req.session.user,
    clientId,
    source: 'row_deleted'
  });
  res.json({ ok: true, rowId, eventId: Number(event.id) });
}));

app.post(`${BASE_PATH}/api/columns`, requireApiAuth, verifyCsrf, asyncRoute(async (req, res) => {
  const quote = await getOrCreateDefaultQuote();
  const clientId = String(req.body.clientId || '');
  const { columns, column, event } = await withTransaction(pgPool, async (client) => {
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`cotacao_v2_events:${quote.id}`]);
    const createdColumn = await addDistributorColumn(
      quote.id,
      String(req.body.anchorKey || ''),
      String(req.body.placement || 'after') === 'before' ? 'before' : 'after',
      req.body.label,
      client
    );
    const columns = await visibleColumns(quote.id, client);
    const column = columns.find((item) => item.key === createdColumn.key) || createdColumn;
    const event = await appendEvent({
      quoteId: quote.id,
      type: 'column_created',
      columnKey: column.key,
      payload: { column, columns },
      user: req.session.user,
      clientId,
      db: client
    });
    return { columns, column, event };
  });
  io.to(`quote:${quote.id}`).emit('columns:changed', { type: 'column_created', column, columns, eventId: Number(event.id), clientId });
  res.json({ ok: true, column, columns, eventId: Number(event.id) });
}));

app.post(`${BASE_PATH}/api/columns/:key/rename`, requireApiAuth, verifyCsrf, asyncRoute(async (req, res) => {
  const quote = await getOrCreateDefaultQuote();
  const clientId = String(req.body.clientId || '');
  const { column, event } = await withTransaction(pgPool, async (client) => {
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`cotacao_v2_events:${quote.id}`]);
    const column = await renameDistributorColumn(
      quote.id,
      String(req.params.key || ''),
      req.body.label,
      req.session.user,
      clientId,
      client
    );
    const event = await appendEvent({
      quoteId: quote.id,
      type: 'column_renamed',
      columnKey: column.key,
      payload: { column },
      user: req.session.user,
      clientId,
      db: client
    });
    return { column, event };
  });
  io.to(`quote:${quote.id}`).emit('columns:changed', { type: 'column_renamed', column, eventId: Number(event.id), clientId });
  res.json({ ok: true, column, eventId: Number(event.id) });
}));

app.post(`${BASE_PATH}/api/columns/:key/move`, requireApiAuth, verifyCsrf, asyncRoute(async (req, res) => {
  const quote = await getOrCreateDefaultQuote();
  const clientId = String(req.body.clientId || '');
  const { columns, column, event } = await withTransaction(pgPool, async (client) => {
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`cotacao_v2_events:${quote.id}`]);
    const movedColumn = await moveDistributorColumn(
      quote.id,
      String(req.params.key || ''),
      String(req.body.direction || 'right') === 'left' ? 'left' : 'right',
      req.session.user,
      clientId,
      client
    );
    await normalizeColumnOrder(quote.id, client);
    const columns = await visibleColumns(quote.id, client);
    const column = columns.find((item) => item.key === movedColumn.key) || movedColumn;
    const event = await appendEvent({
      quoteId: quote.id,
      type: 'column_moved',
      columnKey: column.key,
      payload: { column, columns },
      user: req.session.user,
      clientId,
      db: client
    });
    return { columns, column, event };
  });
  io.to(`quote:${quote.id}`).emit('columns:changed', { type: 'column_moved', column, columns, eventId: Number(event.id), clientId });
  res.json({ ok: true, column, columns, eventId: Number(event.id) });
}));

app.delete(`${BASE_PATH}/api/columns/:key`, requireApiAuth, verifyCsrf, asyncRoute(async (req, res) => {
  const quote = await getOrCreateDefaultQuote();
  const columnKey = String(req.params.key || '');
  const { columns, event } = await withTransaction(pgPool, async (client) => {
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`cotacao_v2_events:${quote.id}`]);
    const column = await findColumnByKey(quote.id, columnKey, { visibleOnly: true }, client);
    if (!isDistributorColumn(column)) {
      const error = new Error('Somente colunas de distribuidoras podem ser apagadas.');
      error.status = 422;
      throw error;
    }
    await client.query(
      `UPDATE cotacao_v2_columns
       SET options = jsonb_set(COALESCE(options, '{}'::jsonb), '{hidden}', 'true'::jsonb, true),
           updated_at = now()
       WHERE quote_id = $1
         AND key = $2`,
      [quote.id, columnKey]
    );
    await logColumnAudit({
      quoteId: quote.id,
      columnKey,
      action: 'delete',
      before: column,
      after: { hidden: true },
      user: req.session.user,
      clientId: String(req.body?.clientId || ''),
      db: client
    });
    await normalizeColumnOrder(quote.id, client);
    const columns = await visibleColumns(quote.id, client);
    const event = await appendEvent({
      quoteId: quote.id,
      type: 'column_deleted',
      columnKey,
      payload: { columnKey, columns },
      user: req.session.user,
      clientId: String(req.body?.clientId || ''),
      db: client
    });
    return { columns, event };
  });
  io.to(`quote:${quote.id}`).emit('columns:changed', { type: 'column_deleted', columnKey, columns, eventId: Number(event.id), clientId: String(req.body?.clientId || '') });
  res.json({ ok: true, columnKey, columns, eventId: Number(event.id) });
}));

app.post(`${BASE_PATH}/api/columns/:key/restore`, requireApiAuth, verifyCsrf, asyncRoute(async (req, res) => {
  const quote = await getOrCreateDefaultQuote();
  const columnKey = String(req.params.key || '');
  const { columns, restoredColumn, event } = await withTransaction(pgPool, async (client) => {
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`cotacao_v2_events:${quote.id}`]);
    const current = await client.query(
      `SELECT *
       FROM cotacao_v2_columns
       WHERE quote_id = $1
         AND key = $2
       LIMIT 1`,
      [quote.id, columnKey]
    );
    const column = current.rows[0];
    if (!isDistributorColumn(column)) {
      const error = new Error('Somente distribuidoras podem ser restauradas.');
      error.status = 422;
      throw error;
    }
    const restored = await client.query(
      `UPDATE cotacao_v2_columns
       SET options = jsonb_set(COALESCE(options, '{}'::jsonb), '{hidden}', 'false'::jsonb, true),
           updated_at = now()
       WHERE quote_id = $1
         AND key = $2
       RETURNING *`,
      [quote.id, columnKey]
    );
    await logColumnAudit({
      quoteId: quote.id,
      columnKey,
      action: 'restore',
      before: column,
      after: restored.rows[0],
      user: req.session.user,
      clientId: String(req.body?.clientId || ''),
      db: client
    });
    await normalizeColumnOrder(quote.id, client);
    const columns = await visibleColumns(quote.id, client);
    const restoredColumn = columns.find((item) => item.key === columnKey) || restored.rows[0];
    const event = await appendEvent({
      quoteId: quote.id,
      type: 'column_restored',
      columnKey,
      payload: { columnKey, column: restoredColumn, columns },
      user: req.session.user,
      clientId: String(req.body?.clientId || ''),
      db: client
    });
    return { columns, restoredColumn, event };
  });
  io.to(`quote:${quote.id}`).emit('columns:changed', { type: 'column_restored', columnKey, column: restoredColumn, columns, eventId: Number(event.id), clientId: String(req.body?.clientId || '') });
  res.json({ ok: true, column: restoredColumn, columns, eventId: Number(event.id) });
}));

app.post(`${BASE_PATH}/api/columns/:key/width`, requireApiAuth, verifyCsrf, asyncRoute(async (req, res) => {
  const quote = await getOrCreateDefaultQuote();
  const columnKey = String(req.params.key || '');
  const { updated, width, event } = await withTransaction(pgPool, async (client) => {
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`cotacao_v2_events:${quote.id}`]);
    const column = await findColumnByKey(quote.id, columnKey, { visibleOnly: true }, client);
    if (!column) {
      const error = new Error('Coluna nao encontrada.');
      error.status = 404;
      throw error;
    }
    const width = Math.max(84, Math.min(620, Number.parseInt(req.body?.width, 10) || 160));
    const updated = await client.query(
      `UPDATE cotacao_v2_columns
       SET width = $3,
           updated_at = now()
       WHERE quote_id = $1
         AND key = $2
       RETURNING *`,
      [quote.id, columnKey, width]
    );
    const event = await appendEvent({
      quoteId: quote.id,
      type: 'column_resized',
      columnKey,
      payload: { columnKey, width },
      user: req.session.user,
      clientId: String(req.body?.clientId || ''),
      db: client
    });
    return { updated, width, event };
  });
  io.to(`quote:${quote.id}`).emit('column:resized', { type: 'column_resized', column: updated.rows[0], columnKey, width, eventId: Number(event.id), clientId: String(req.body?.clientId || '') });
  res.json({ ok: true, column: updated.rows[0], eventId: Number(event.id) });
}));

app.put(`${BASE_PATH}/api/styles`, requireApiAuth, verifyCsrf, asyncRoute(async (req, res) => {
  const quote = await getOrCreateDefaultQuote();
  const style = normalizeStylePayload(req.body || {});
  if (!style) {
    return res.status(422).json({ ok: false, error: 'Estilo invalido.' });
  }
  if (style.columnKey && !(await findColumnByKey(quote.id, style.columnKey, { visibleOnly: true }))) {
    return res.status(422).json({ ok: false, error: 'Coluna invalida.' });
  }
  if (style.rowId && !(await activeRowExists(quote.id, style.rowId))) {
    return res.status(422).json({ ok: false, error: 'Linha invalida.' });
  }
  const { result, event } = await withTransaction(pgPool, async (client) => {
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`cotacao_v2_events:${quote.id}`]);
    const result = await client.query(
      `INSERT INTO cotacao_v2_styles (quote_id, style_key, scope, row_id, column_key, background, color, updated_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT (quote_id, style_key)
       DO UPDATE SET background = EXCLUDED.background,
                     color = EXCLUDED.color,
                     updated_by = EXCLUDED.updated_by,
                     updated_at = now()
       RETURNING id,
                 style_key AS "styleKey",
                 scope,
                 row_id AS "rowId",
                 column_key AS "columnKey",
                 background,
                 color,
                 updated_by AS "updatedBy",
                 updated_at AS "updatedAt"`,
      [
        quote.id,
        style.styleKey,
        style.scope,
        style.rowId,
        style.columnKey,
        style.background,
        style.color,
        req.session.user?.username || null
      ]
    );
    const event = await appendEvent({
      quoteId: quote.id,
      type: 'style_updated',
      payload: { style: result.rows[0] },
      user: req.session.user,
      clientId: String(req.body.clientId || ''),
      db: client
    });
    return { result, event };
  });
  io.to(`quote:${quote.id}`).emit('style:update', {
    style: result.rows[0],
    eventId: Number(event.id),
    clientId: String(req.body.clientId || '')
  });
  res.json({ ok: true, style: result.rows[0], eventId: Number(event.id) });
}));

app.put(`${BASE_PATH}/api/styles/batch`, requireApiAuth, verifyCsrf, asyncRoute(async (req, res) => {
  const quote = await getOrCreateDefaultQuote();
  const rawStyles = Array.isArray(req.body.styles) ? req.body.styles : [];
  if (rawStyles.length > 1000) {
    return res.status(422).json({ ok: false, error: 'Lote limitado a 1000 estilos por requisicao.' });
  }
  const stylesByKey = new Map();
  for (const rawStyle of rawStyles) {
    const style = normalizeStylePayload(rawStyle || {});
    if (!style) {
      return res.status(422).json({ ok: false, error: 'Lote contem estilo invalido.' });
    }
    stylesByKey.set(style.styleKey, style);
  }
  const styles = Array.from(stylesByKey.values());
  if (!styles.length) {
    return res.status(422).json({ ok: false, error: 'Nenhum estilo informado.' });
  }
  const allowedColumns = await visibleColumnKeySet(quote.id, styles.map((style) => style.columnKey).filter(Boolean));
  const allowedRows = await activeRowIdSet(quote.id, styles.map((style) => style.rowId).filter(Boolean));
  if (styles.some((style) => (style.columnKey && !allowedColumns.has(style.columnKey)) || (style.rowId && !allowedRows.has(style.rowId)))) {
    return res.status(422).json({ ok: false, error: 'Lote contem alvo invalido.' });
  }

  const client = await pgPool.connect();
  const updatedStyles = [];
  let event;
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`cotacao_v2_events:${quote.id}`]);
    for (const style of styles) {
      const result = await client.query(
        `INSERT INTO cotacao_v2_styles (quote_id, style_key, scope, row_id, column_key, background, color, updated_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT (quote_id, style_key)
         DO UPDATE SET background = EXCLUDED.background,
                       color = EXCLUDED.color,
                       updated_by = EXCLUDED.updated_by,
                       updated_at = now()
         RETURNING id,
                   style_key AS "styleKey",
                   scope,
                   row_id AS "rowId",
                   column_key AS "columnKey",
                   background,
                   color,
                   updated_by AS "updatedBy",
                   updated_at AS "updatedAt"`,
        [
          quote.id,
          style.styleKey,
          style.scope,
          style.rowId,
          style.columnKey,
          style.background,
          style.color,
          req.session.user?.username || null
        ]
      );
      updatedStyles.push(result.rows[0]);
    }
    event = await appendEvent({
      quoteId: quote.id,
      type: 'styles_batch_updated',
      payload: { styles: updatedStyles },
      user: req.session.user,
      clientId: String(req.body.clientId || ''),
      db: client
    });
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }

  io.to(`quote:${quote.id}`).emit('styles:update', {
    styles: updatedStyles,
    eventId: Number(event.id),
    clientId: String(req.body.clientId || '')
  });
  res.json({ ok: true, styles: updatedStyles, eventId: Number(event.id) });
}));

app.delete(`${BASE_PATH}/api/styles`, requireApiAuth, verifyCsrf, asyncRoute(async (req, res) => {
  const quote = await getOrCreateDefaultQuote();
  const target = normalizeStyleTarget(req.body || {});
  if (!target) {
    return res.status(422).json({ ok: false, error: 'Alvo de estilo invalido.' });
  }
  const { event } = await withTransaction(pgPool, async (client) => {
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`cotacao_v2_events:${quote.id}`]);
    await client.query(
      'DELETE FROM cotacao_v2_styles WHERE quote_id = $1 AND style_key = $2',
      [quote.id, target.styleKey]
    );
    const event = await appendEvent({
      quoteId: quote.id,
      type: 'style_deleted',
      payload: { styleKey: target.styleKey },
      user: req.session.user,
      clientId: String(req.body.clientId || ''),
      db: client
    });
    return { event };
  });
  io.to(`quote:${quote.id}`).emit('style:delete', {
    styleKey: target.styleKey,
    eventId: Number(event.id),
    clientId: String(req.body.clientId || '')
  });
  res.json({ ok: true, styleKey: target.styleKey, eventId: Number(event.id) });
}));

app.delete(`${BASE_PATH}/api/styles/batch`, requireApiAuth, verifyCsrf, asyncRoute(async (req, res) => {
  const quote = await getOrCreateDefaultQuote();
  const rawTargets = Array.isArray(req.body.targets) ? req.body.targets : [];
  if (rawTargets.length > 1000) {
    return res.status(422).json({ ok: false, error: 'Lote limitado a 1000 estilos por requisicao.' });
  }
  const targetsByKey = new Map();
  for (const rawTarget of rawTargets) {
    const target = normalizeStyleTarget(rawTarget || {});
    if (!target) {
      return res.status(422).json({ ok: false, error: 'Lote contem alvo de estilo invalido.' });
    }
    targetsByKey.set(target.styleKey, target);
  }
  const targets = Array.from(targetsByKey.values());
  if (!targets.length) {
    return res.status(422).json({ ok: false, error: 'Nenhum alvo informado.' });
  }
  const allowedColumns = await visibleColumnKeySet(quote.id, targets.map((target) => target.columnKey).filter(Boolean));
  const allowedRows = await activeRowIdSet(quote.id, targets.map((target) => target.rowId).filter(Boolean));
  if (targets.some((target) => (target.columnKey && !allowedColumns.has(target.columnKey)) || (target.rowId && !allowedRows.has(target.rowId)))) {
    return res.status(422).json({ ok: false, error: 'Lote contem alvo invalido.' });
  }
  const styleKeys = targets.map((target) => target.styleKey);
  const { event } = await withTransaction(pgPool, async (client) => {
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`cotacao_v2_events:${quote.id}`]);
    await client.query(
      'DELETE FROM cotacao_v2_styles WHERE quote_id = $1 AND style_key = ANY($2::text[])',
      [quote.id, styleKeys]
    );
    const event = await appendEvent({
      quoteId: quote.id,
      type: 'styles_batch_deleted',
      payload: { styleKeys },
      user: req.session.user,
      clientId: String(req.body.clientId || ''),
      db: client
    });
    return { event };
  });
  io.to(`quote:${quote.id}`).emit('styles:delete', {
    styleKeys,
    eventId: Number(event.id),
    clientId: String(req.body.clientId || '')
  });
  res.json({ ok: true, styleKeys, eventId: Number(event.id) });
}));

app.patch(`${BASE_PATH}/api/cells`, requireApiAuth, verifyCsrf, asyncRoute(async (req, res) => {
  const quote = await getOrCreateDefaultQuote();
  const rowId = String(req.body.rowId || '');
  const columnKey = String(req.body.columnKey || '');
  const value = String(req.body.value ?? '');
  const clientId = String(req.body.clientId || '');
  const hasExpectedValue = Object.hasOwn(req.body || {}, 'expectedValue');
  const expectedValue = String(req.body.expectedValue ?? '');
  if (!rowId || !(await findColumnByKey(quote.id, columnKey, { visibleOnly: true, editableOnly: true }))) {
    return res.status(422).json({ ok: false, error: 'Celula invalida.' });
  }
  const client = await pgPool.connect();
  let row;
  let previousValue = '';
  let payload;
  let event;
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`cotacao_v2_events:${quote.id}`]);
    const current = await client.query(
      `SELECT id, position, values, version, updated_at
       FROM cotacao_v2_rows
       WHERE id = $1
         AND quote_id = $2
         AND deleted_at IS NULL
       FOR UPDATE`,
      [rowId, quote.id]
    );
    const currentRow = current.rows[0];
    if (!currentRow) {
      await client.query('ROLLBACK');
      return res.status(404).json({ ok: false, error: 'Linha nao encontrada.' });
    }
    previousValue = String(currentRow.values?.[columnKey] ?? '');
    const updated = await client.query(
      `UPDATE cotacao_v2_rows
       SET values = jsonb_set(COALESCE(values, '{}'::jsonb), ARRAY[$2], to_jsonb($3::text), true),
           version = version + 1,
           updated_at = now()
       WHERE id = $1 AND quote_id = $4
       RETURNING id, position, values, version, updated_at`,
      [rowId, columnKey, value, quote.id]
    );
    row = updated.rows[0];
    const clearedStyleKeys = await clearProductCellStyles(client, quote.id, [{
      rowId,
      columnKey,
      previousValue,
      value
    }]);
    payload = {
      rowId: row.id,
      columnKey,
      value,
      previousValue,
      expectedValue: hasExpectedValue ? expectedValue : null,
      overwroteRemote: hasExpectedValue && previousValue !== expectedValue,
      version: Number(row.version),
      updatedAt: row.updated_at,
      clearedStyleKeys
    };
    event = await appendEvent({
      quoteId: quote.id,
      type: 'cell_updated',
      rowId: row.id,
      columnKey,
      payload,
      user: req.session.user,
      clientId,
      db: client
    });
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
  io.to(`quote:${quote.id}`).emit('cell:update', {
    ...payload,
    eventId: Number(event.id),
    user: userPublic(req.session.user),
    clientId
  });
  await syncEncomendaRemindersForRows(quote.id, [row.id], {
    user: req.session.user,
    clientId,
    source: 'cell_updated'
  });
  return res.json({ ok: true, ...payload, eventId: Number(event.id) });
}));

app.patch(`${BASE_PATH}/api/cells/batch`, requireApiAuth, verifyCsrf, asyncRoute(async (req, res) => {
  if (Array.isArray(req.body.changes) && req.body.changes.length > 1000) {
    return res.status(422).json({ ok: false, error: 'Lote excede o limite de 1000 celulas.' });
  }
  const quote = await getOrCreateDefaultQuote();
  const clientId = String(req.body.clientId || '');
  const changes = sortCellChangesForLocking(
    Array.isArray(req.body.changes) ? req.body.changes : []
  );
  if (!changes.length) {
    return res.status(422).json({ ok: false, error: 'Nenhuma celula informada.' });
  }
  const allowed = await editableColumnKeySet(quote.id, changes.map((change) => change?.columnKey));
  if (changes.some((change) => !change?.rowId || !allowed.has(String(change.columnKey || '')))) {
    return res.status(422).json({ ok: false, error: 'Lote contem celula invalida.' });
  }

  const client = await pgPool.connect();
  const updatedCells = [];
  const acknowledgedCells = [];
  let clearedStyleKeys = [];
  let event = null;
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`cotacao_v2_events:${quote.id}`]);
    for (const raw of changes) {
      const rowId = String(raw.rowId || '');
      const columnKey = String(raw.columnKey || '');
      const value = String(raw.value ?? '');
      const hasExpectedValue = Object.hasOwn(raw || {}, 'expectedValue');
      const expectedValue = String(raw.expectedValue ?? '');
      const current = await client.query(
        `SELECT id, position, values, version, updated_at
         FROM cotacao_v2_rows
         WHERE id = $1
           AND quote_id = $2
           AND deleted_at IS NULL
         FOR UPDATE`,
        [rowId, quote.id]
      );
      const currentRow = current.rows[0];
      if (!currentRow) {
        await client.query('ROLLBACK');
        return res.status(404).json({ ok: false, error: 'Linha nao encontrada.', rowId });
      }
      const previousValue = String(currentRow.values?.[columnKey] ?? '');
      if (previousValue === value) {
        acknowledgedCells.push({
          rowId: currentRow.id,
          columnKey,
          value,
          previousValue: value,
          expectedValue: hasExpectedValue ? expectedValue : null,
          overwroteRemote: false,
          version: Number(currentRow.version),
          updatedAt: currentRow.updated_at
        });
        continue;
      }
      const updated = await client.query(
        `UPDATE cotacao_v2_rows
         SET values = jsonb_set(COALESCE(values, '{}'::jsonb), ARRAY[$2], to_jsonb($3::text), true),
             version = version + 1,
             updated_at = now()
         WHERE id = $1 AND quote_id = $4
         RETURNING id, position, values, version, updated_at`,
        [rowId, columnKey, value, quote.id]
      );
      const updatedCell = {
        rowId: updated.rows[0].id,
        columnKey,
        value,
        previousValue,
        expectedValue: hasExpectedValue ? expectedValue : null,
        overwroteRemote: hasExpectedValue && previousValue !== expectedValue,
        version: Number(updated.rows[0].version),
        updatedAt: updated.rows[0].updated_at
      };
      updatedCells.push(updatedCell);
      acknowledgedCells.push(updatedCell);
    }
    if (updatedCells.length) {
      clearedStyleKeys = await clearProductCellStyles(client, quote.id, updatedCells);
      event = await appendEvent({
        quoteId: quote.id,
        type: 'cells_batch_updated',
        payload: { cells: updatedCells, clearedStyleKeys },
        user: req.session.user,
        clientId,
        db: client
      });
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }

  if (!updatedCells.length) {
    return res.json({ ok: true, cells: acknowledgedCells, clearedStyleKeys: [], eventId: null, noop: true });
  }

  io.to(`quote:${quote.id}`).emit('cells:update', {
    cells: updatedCells,
    clearedStyleKeys,
    eventId: Number(event.id),
    user: userPublic(req.session.user),
    clientId
  });
  await syncEncomendaRemindersForRows(quote.id, updatedCells.map((cell) => cell.rowId), {
    user: req.session.user,
    clientId,
    source: 'cells_batch_updated'
  });
  return res.json({ ok: true, cells: acknowledgedCells, clearedStyleKeys, eventId: Number(event.id) });
}));

app.post(`${BASE_PATH}/api/rules`, requireApiAuth, verifyCsrf, asyncRoute(async (req, res) => {
  const quote = await getOrCreateDefaultQuote();
  const columnKey = String(req.body.columnKey || 'categoria');
  if (!(await findColumnByKey(quote.id, columnKey, { visibleOnly: true, editableOnly: true }))) {
    return res.status(422).json({ ok: false, error: 'Coluna invalida.' });
  }
  const value = String(req.body.value || '').trim();
  if (!value) {
    return res.status(422).json({ ok: false, error: 'Informe o texto da regra.' });
  }
  const { result, event } = await withTransaction(pgPool, async (client) => {
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`cotacao_v2_events:${quote.id}`]);
    const result = await client.query(
      `INSERT INTO cotacao_v2_rules (quote_id, name, target, column_key, operator, value, background, color, show_timestamp, priority)
       VALUES ($1, $2, 'cell', $3, $4, $5, $6, $7, $8, 100)
       RETURNING *`,
      [
        quote.id,
        `Regra ${value}`,
        columnKey,
        normalizeRuleOperator(req.body.operator),
        value,
        normalizeHexColor(req.body.background),
        '#111827',
        normalizeBoolean(req.body.showTimestamp)
      ]
    );
    const event = await appendEvent({
      quoteId: quote.id,
      type: 'rule_created',
      payload: { rule: result.rows[0] },
      user: req.session.user,
      clientId: String(req.body.clientId || ''),
      db: client
    });
    return { result, event };
  });
  io.to(`quote:${quote.id}`).emit('rules:update', { rules: [result.rows[0]], mode: 'created', eventId: Number(event.id) });
  res.json({ ok: true, rule: result.rows[0], eventId: Number(event.id) });
}));

app.patch(`${BASE_PATH}/api/rules/:id`, requireApiAuth, verifyCsrf, asyncRoute(async (req, res) => {
  const quote = await getOrCreateDefaultQuote();
  const id = String(req.params.id || '');
  const columnKey = String(req.body.columnKey || 'categoria');
  if (!(await findColumnByKey(quote.id, columnKey, { visibleOnly: true, editableOnly: true }))) {
    return res.status(422).json({ ok: false, error: 'Coluna invalida.' });
  }
  const value = String(req.body.value || '').trim();
  if (!value) {
    return res.status(422).json({ ok: false, error: 'Informe o texto da regra.' });
  }
  const { result, event } = await withTransaction(pgPool, async (client) => {
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`cotacao_v2_events:${quote.id}`]);
    const result = await client.query(
      `UPDATE cotacao_v2_rules
       SET name = $3,
           target = 'cell',
           column_key = $4,
           operator = $5,
           value = $6,
           background = $7,
           color = $8,
           show_timestamp = $9,
           enabled = true,
           updated_at = now()
       WHERE id = $1 AND quote_id = $2
       RETURNING *`,
      [
        id,
        quote.id,
        `Regra ${value}`,
        columnKey,
        normalizeRuleOperator(req.body.operator),
        value,
        normalizeHexColor(req.body.background),
        '#111827',
        normalizeBoolean(req.body.showTimestamp)
      ]
    );
    if (!result.rows[0]) {
      const error = new Error('Regra nao encontrada.');
      error.status = 404;
      throw error;
    }
    const event = await appendEvent({
      quoteId: quote.id,
      type: 'rule_updated',
      payload: { rule: result.rows[0] },
      user: req.session.user,
      clientId: String(req.body.clientId || ''),
      db: client
    });
    return { result, event };
  });
  io.to(`quote:${quote.id}`).emit('rules:update', { rules: [result.rows[0]], mode: 'updated', eventId: Number(event.id) });
  res.json({ ok: true, rule: result.rows[0], eventId: Number(event.id) });
}));

app.delete(`${BASE_PATH}/api/rules/:id`, requireApiAuth, verifyCsrf, asyncRoute(async (req, res) => {
  const quote = await getOrCreateDefaultQuote();
  const id = String(req.params.id || '');
  const { event } = await withTransaction(pgPool, async (client) => {
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`cotacao_v2_events:${quote.id}`]);
    await client.query('DELETE FROM cotacao_v2_rules WHERE id = $1 AND quote_id = $2', [id, quote.id]);
    const event = await appendEvent({
      quoteId: quote.id,
      type: 'rule_deleted',
      payload: { id },
      user: req.session.user,
      clientId: String(req.body?.clientId || ''),
      db: client
    });
    return { event };
  });
  io.to(`quote:${quote.id}`).emit('rules:update', { id, mode: 'deleted', eventId: Number(event.id) });
  res.json({ ok: true, id, eventId: Number(event.id) });
}));

app.get(`${BASE_PATH}/api/diagnostics`, requireApiAuth, asyncRoute(async (req, res) => {
  const startedAt = Date.now();
  const sheetStartedAt = Date.now();
  const sheet = await loadSheet();
  const loadSheetMs = Date.now() - sheetStartedAt;
  const snapshotBytes = jsonByteLength({
    quote: sheet.quote,
    columns: sheet.columns,
    rows: sheet.rows,
    rules: sheet.rules,
    styles: sheet.styles,
    lastEventId: sheet.lastEventId
  });
  const [eventCount, lastEvents, auditCount, redisPing, performanceIndexes, auth] = await Promise.all([
    pgPool.query('SELECT COUNT(*)::int AS total FROM cotacao_v2_events WHERE quote_id = $1', [sheet.quote.id]),
    pgPool.query(
      `SELECT id, type, row_id AS "rowId", column_key AS "columnKey", username, client_id AS "clientId", created_at AS "createdAt"
       FROM cotacao_v2_events
       WHERE quote_id = $1
       ORDER BY id DESC
       LIMIT 12`,
      [sheet.quote.id]
    ),
    pgPool.query('SELECT COUNT(*)::int AS total FROM cotacao_v2_column_audit WHERE quote_id = $1', [sheet.quote.id]),
    redis.ping(),
    listExpectedPerformanceIndexes(),
    coreAuthHealth()
  ]);
  const presence = await activePresence(sheet.quote.id);
  res.json({
    ok: true,
    service: 'cotacao-v2',
    quoteId: sheet.quote.id,
    rows: sheet.rows.length,
    columns: sheet.columns.length,
    rules: sheet.rules.length,
    styles: sheet.styles.length,
    events: eventCount.rows[0].total,
    lastEventId: sheet.lastEventId,
    lastEvents: lastEvents.rows,
    columnAudit: auditCount.rows[0].total,
    presence,
    googleSheetsConfigured: Boolean(GOOGLE_SHEETS_SPREADSHEET_ID && (GOOGLE_SHEETS_SERVICE_ACCOUNT_JSON || GOOGLE_SHEETS_SERVICE_ACCOUNT_FILE)),
    backupDir: BACKUP_DIR,
    redis: redisPing,
    auth,
    safety: {
      stage: 'etapa-5',
      bootstrapFallback: true,
      incrementalDeltaEnabled: true,
      simpleMutationSnapshotAvoidance: true,
      optimisticBatchFills: true,
      styleBatchMutations: true,
      deltaEndpoint: `${BASE_PATH}/api/events?after=:eventId`,
      deltaEventLimit: DELTA_EVENT_LIMIT,
      destructiveChanges: false,
      oldCotacaoPhpFallback: false,
      backupBeforeImportRestore: true,
      importRestoreRequiresStrongPermission: true,
      currentUserCanImportRestore: hasStrongCotacaoPermission(req.session.user)
    },
    performance: {
      loadSheetMs,
      snapshotBytes,
      snapshotRows: sheet.rows.length,
      snapshotColumns: sheet.columns.length,
      snapshotRules: sheet.rules.length,
      snapshotStyles: sheet.styles.length,
      expectedIndexes: performanceIndexes
    },
    latencyMs: Date.now() - startedAt
  });
}));

app.get(`${BASE_PATH}/api/google-sheets/status`, requireApiAuth, asyncRoute(async (_req, res) => {
  res.json({
    ok: true,
    configured: Boolean(GOOGLE_SHEETS_SPREADSHEET_ID && (GOOGLE_SHEETS_SERVICE_ACCOUNT_JSON || GOOGLE_SHEETS_SERVICE_ACCOUNT_FILE)),
    spreadsheetId: GOOGLE_SHEETS_SPREADSHEET_ID ? 'configured' : '',
    range: GOOGLE_SHEETS_RANGE
  });
}));

app.post(`${BASE_PATH}/api/google-sheets/export`, requireApiAuth, verifyCsrf, asyncRoute(async (req, res) => {
  const sheet = await loadSheet();
  const range = String(req.body.range || GOOGLE_SHEETS_RANGE);
  const values = matrixFromSheet(sheet);
  const result = await googleSheetsRequest('PUT', range, { majorDimension: 'ROWS', values });
  const event = await appendEvent({
    quoteId: sheet.quote.id,
    type: 'google_sheets_exported',
    payload: { range, updatedCells: result.updatedCells || 0 },
    user: req.session.user,
    clientId: String(req.body.clientId || '')
  });
  res.json({ ok: true, range, result, eventId: Number(event.id) });
}));

app.post(`${BASE_PATH}/api/google-sheets/import`, requireApiAuth, verifyCsrf, requireStrongCotacaoPermission, asyncRoute(async (req, res) => {
  const sheet = await loadSheet();
  const range = String(req.body.range || GOOGLE_SHEETS_RANGE);
  const data = await googleSheetsRequest('GET', range);
  const rows = rowsFromMatrix(data.values || [], sheet.columns);
  const backup = await createBackup(sheet.quote.id, req.session.user?.username);
  let event;
  const inserted = await replaceRowsFromImport(sheet.quote.id, rows, async (client, insertedRows) => {
    event = await appendEvent({
      quoteId: sheet.quote.id,
      type: 'google_sheets_imported',
      payload: { range, rows: insertedRows.length, backup: backup.name },
      user: req.session.user,
      clientId: String(req.body.clientId || ''),
      db: client
    });
  });
  io.to(`quote:${sheet.quote.id}`).emit('sheet:reload', { eventId: Number(event.id), clientId: String(req.body.clientId || '') });
  const reminderSync = await syncEncomendaRemindersForQuote(sheet.quote.id, {
    user: req.session.user,
    clientId: String(req.body.clientId || ''),
    source: 'google_sheets_import'
  });
  res.json({ ok: true, range, rows: inserted.length, backup: backup.name, encomendaReminders: reminderSync, eventId: Number(event.id) });
}));

app.get(`${BASE_PATH}/api/backups`, requireApiAuth, asyncRoute(async (_req, res) => {
  const backups = await listBackups();
  res.json({ ok: true, backups });
}));

app.post(`${BASE_PATH}/api/backups`, requireApiAuth, verifyCsrf, asyncRoute(async (req, res) => {
  const sheet = await loadSheet();
  const backup = await createBackup(sheet.quote.id, req.session.user?.username);
  const event = await appendEvent({
    quoteId: sheet.quote.id,
    type: 'backup_created',
    payload: { name: backup.name, bytes: backup.bytes },
    user: req.session.user,
    clientId: String(req.body.clientId || '')
  });
  res.json({ ok: true, backup: { name: backup.name, bytes: backup.bytes }, eventId: Number(event.id) });
}));

app.post(`${BASE_PATH}/api/backups/:name/restore`, requireApiAuth, verifyCsrf, requireStrongCotacaoPermission, asyncRoute(async (req, res) => {
  const sheet = await loadSheet();
  let event;
  const rows = await restoreBackup(String(req.params.name || ''), sheet.quote.id, async (client, insertedRows) => {
    event = await appendEvent({
      quoteId: sheet.quote.id,
      type: 'backup_restored',
      payload: { name: String(req.params.name || ''), rows: insertedRows.length },
      user: req.session.user,
      clientId: String(req.body.clientId || ''),
      db: client
    });
  });
  io.to(`quote:${sheet.quote.id}`).emit('sheet:reload', { eventId: Number(event.id), clientId: String(req.body.clientId || '') });
  const reminderSync = await syncEncomendaRemindersForQuote(sheet.quote.id, {
    user: req.session.user,
    clientId: String(req.body.clientId || ''),
    source: 'backup_restore'
  });
  res.json({ ok: true, rows: rows.length, encomendaReminders: reminderSync, eventId: Number(event.id) });
}));

io.on('connection', (socket) => {
  let authorizationCheck = null;
  let authorizedUntil = 0;
  function checkAuthorization() {
    if (socket.disconnected) return Promise.resolve(false);
    if (authorizationCheck) return authorizationCheck;
    if (Date.now() < authorizedUntil) return Promise.resolve(true);
    authorizationCheck = (async () => {
      try {
        const user = await authorizedSocketUser(socket);
        if (!user || socket.disconnected) {
          socket.disconnect(true);
          return false;
        }
        socket.user = user;
        authorizedUntil = Date.now() + 5000;
        return true;
      } catch {
        socket.disconnect(true);
        return false;
      } finally {
        authorizationCheck = null;
      }
    })();
    return authorizationCheck;
  }
  const authorizationInterval = setInterval(() => { void checkAuthorization(); }, 60000);
  authorizationInterval.unref();

  let eventQueue = Promise.resolve();
  function handleEvent(callback) {
    return (payload) => {
      eventQueue = eventQueue.then(async () => {
        if (await checkAuthorization()) await callback(payload);
      }).catch((error) => {
        console.error('[cotacao] socket event error', error);
      });
      return eventQueue;
    };
  }

  socket.on('join', handleEvent(async (payload) => {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return;
    const { quoteId, clientId } = payload;
    if (!['string', 'number'].includes(typeof quoteId) ||
        !/^[a-zA-Z0-9_-]{1,100}$/.test(String(quoteId)) ||
        typeof clientId !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(clientId)) return;
    if (socket.quoteId && (socket.quoteId !== String(quoteId) || socket.clientId !== clientId)) {
      await socket.leave(`quote:${socket.quoteId}`);
      await redis.del(`cotacao:presence:${socket.quoteId}:${socket.clientId}`);
    }
    socket.quoteId = String(quoteId);
    socket.clientId = clientId;
    await socket.join(`quote:${socket.quoteId}`);
    await updatePresence(socket, {});
  }));

  socket.on('presence:update', handleEvent(async (payload = {}) => {
    if (!socket.quoteId || !socket.clientId || !payload || typeof payload !== 'object' || Array.isArray(payload)) return;
    if (payload.rowId != null && !['string', 'number'].includes(typeof payload.rowId)) return;
    if (payload.columnKey != null && typeof payload.columnKey !== 'string') return;
    if (payload.filter != null && (typeof payload.filter !== 'object' || Array.isArray(payload.filter))) return;
    await updatePresence(socket, payload);
  }));

  socket.on('disconnect', () => {
    clearInterval(authorizationInterval);
    void eventQueue.then(async () => {
      if (socket.quoteId && socket.clientId) {
        await redis.del(`cotacao:presence:${socket.quoteId}:${socket.clientId}`);
        const presence = await activePresence(socket.quoteId);
        io.to(`quote:${socket.quoteId}`).emit('presence:update', presence);
      }
    }).catch((error) => console.error('[cotacao] socket disconnect error', error));
  });
});

async function updatePresence(socket, payload) {
  const item = {
    clientId: socket.clientId,
    userId: socket.user.id,
    username: socket.user.username,
    role: socket.user.role || 'user',
    rowId: payload.rowId || null,
    columnKey: payload.columnKey || null,
    filter: payload.filter || null,
    editing: Boolean(payload.editing),
    updatedAt: new Date().toISOString()
  };
  await redis.set(`cotacao:presence:${socket.quoteId}:${socket.clientId}`, JSON.stringify(item), { EX: 30 });
  const presence = await activePresence(socket.quoteId);
  io.to(`quote:${socket.quoteId}`).emit('presence:update', presence);
}

app.use((error, req, res, _next) => {
  console.error('[cotacao] request error', error);
  const status = Number(error.statusCode || error.status || 500);
  if (error.code === 'HOME_SSO_UNAVAILABLE') {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Retry-After', '5');
    if (req.method === 'GET' && [BASE_PATH, `${BASE_PATH}/`, `${BASE_PATH}/index.php`, `${BASE_PATH}/login`, `${BASE_PATH}/login.php`].includes(req.path)) {
      return res.status(503).type('html').send(`<!doctype html><html lang="pt-BR"><meta charset="utf-8"><title>Cotação indisponível</title><h1>Autenticação temporariamente indisponível</h1><p>Aguarde um momento e tente novamente.</p><a href="${BASE_PATH}/">Tentar novamente</a></html>`);
    }
    return res.status(503).json({ ok: false, error: 'Autenticacao temporariamente indisponivel. Tente novamente.' });
  }
  res.status(status >= 400 && status < 600 ? status : 500).json({
    ok: false,
    error: status === 400 ? 'Requisicao invalida.' : 'Erro interno da cotacao.'
  });
});

async function start() {
  await withRetry('redis', () => redis.connect());
  await withRetry('postgres', () => pgPool.query('SELECT 1'));
  await withRetry('core-postgres', () => corePgPool.query('SELECT 1'));
  await ensureSchema();
  await getOrCreateDefaultQuote();
  server.listen(PORT, () => {
    console.log(`[cotacao] listening on ${PORT}${BASE_PATH}`);
  });
  processDueEncomendaReminders().catch((error) => console.warn('[cotacao] encomenda reminder worker failed', error));
  setInterval(() => {
    processDueEncomendaReminders().catch((error) => console.warn('[cotacao] encomenda reminder worker failed', error));
  }, ENCOMENDA_REMINDER_WORKER_INTERVAL_MS).unref();
}

start().catch((error) => {
  console.error('[cotacao] startup failed', error);
  process.exit(1);
});
