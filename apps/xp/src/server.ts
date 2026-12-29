import { BlockList, isIP } from 'node:net';
import bcrypt from 'bcryptjs';
import connectPgSimple from 'connect-pg-simple';
import crypto from 'crypto';
import express, { type NextFunction, type Request, type Response } from 'express';
import session from 'express-session';
import fs from 'fs/promises';
import multer from 'multer';
import path from 'path';
import pg from 'pg';
import { fileURLToPath } from 'url';
import { parseSafeImageMetadata } from './image-metadata.js';
import { photoPreview, readPhotoPreview, XP_UPLOAD_MAX_BYTES } from './image-preview.js';

const { Pool } = pg;
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

type User = {
  id: number;
  username: string;
  role: string;
};

type Flash = {
  type: 'success' | 'error' | '';
  message: string;
};

type CoreUserRow = {
  id: string;
  username: string;
  password_hash: string;
  role: string;
  active: boolean;
};

type EmployeeRow = {
  id: string;
  legacy_mysql_id: string | null;
  name: string;
  photo_path: string | null;
  status: 'ativo' | 'inativo';
  system_key: string | null;
  created_by: number | null;
  created_at: string;
  updated_at: string | null;
  deleted_at: string | null;
  total_amount_cents?: string | number | null;
  total_xp?: string | number | null;
  month_amount_cents?: string | number | null;
  month_xp?: string | number | null;
};

type LinkedXpProfileRow = {
  id: string;
  name: string;
  photo_path: string | null;
  system_key: string | null;
  updated_at: string | null;
  total_xp: string | number | null;
  month_xp: string | number | null;
  rank: string | number;
};

type EmployeeView = {
  id: number;
  legacy_mysql_id: number | null;
  name: string;
  photo_path: string;
  is_admin: boolean;
  rank: number;
  total_amount_cents: number;
  total_xp: number;
  month_amount_cents: number;
  month_xp: number;
  progress: Progress;
};

type SaleRow = {
  id: string;
  legacy_mysql_id: string | null;
  employee_id: string;
  sale_date: string;
  amount_cents: string | number;
  xp_points: string | number;
  note: string | null;
  created_by: number | null;
  created_at: string;
  deleted_at: string | null;
  deleted_by: number | null;
  source: string | null;
  employee_name?: string;
};

type Progress = {
  level: number;
  is_max: boolean;
  next_level: number;
  level_start_xp: number;
  next_level_total_xp: number;
  progress_xp: number;
  required_xp: number;
  remaining_xp: number;
  percent: number;
};

type MonthContext = {
  month: string;
  start: string;
  end: string;
  label: string;
  prev: string;
  next: string;
};

declare module 'express-session' {
  interface SessionData {
    csrfToken?: string;
    flash?: Flash;
    loginAttempts?: number[];
    loginBlockedUntil?: number;
    returnTo?: string;
    user?: User;
    authenticationSource?: 'home' | 'direct';
  }
}

const env = process.env;
const SERVICE_NAME = 'xp';
const SERVICE_VERSION = '1.1.0';
const BASE_PATH = normalizeBasePath(env.BASE_PATH || '/xp');
const PORT = Number.parseInt(env.PORT || '3600', 10);
const SESSION_SECRET = env.XP_SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const HOME_SSO_INTERNAL_URL = String(env.WIMIFARMA_HOME_SSO_INTERNAL_URL || 'http://wimifarma-com-web/home-sso.php').trim();
const HOME_SSO_TIMEOUT_MS = Math.max(300, Math.min(5000, Number.parseInt(env.WIMIFARMA_HOME_SSO_TIMEOUT_MS || '1200', 10) || 1200));
const XP_POINTS_PER_THOUSAND_REAIS = 2500;
const XP_FIRST_LEVEL_REQUIREMENT = 30000;
const XP_MAX_LEVEL = 10000;
const XP_UPLOAD_ALLOWED_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const XP_TRACK_DYNAMIC_LEVELS = 20;
const XP_TRACK_REGIONS = [
  { id: 'vale', name: 'Vale Verde', short: 'Vale', marks: ['Estrela dourada', 'Baú do vale', 'Moinho', 'Castelo'] },
  { id: 'costa', name: 'Costa das Marés', short: 'Costa', marks: ['Concha', 'Veleiro', 'Joia das marés', 'Farol'] },
  { id: 'dunas', name: 'Dunas do Sol', short: 'Dunas', marks: ['Sol', 'Oásis', 'Pirâmide', 'Palácio'] },
  { id: 'geada', name: 'Picos de Cristal', short: 'Picos', marks: ['Floco de neve', 'Pinheiro', 'Cristal', 'Fortaleza de gelo'] },
  { id: 'cosmos', name: 'Reino das Estrelas', short: 'Cosmos', marks: ['Cometa', 'Planeta', 'Foguete', 'Coroa de campeão'] },
];
const XP_TRACK_BASE_LEVELS = XP_TRACK_REGIONS.length * XP_TRACK_DYNAMIC_LEVELS;
const XP_ADMIN_SYSTEM_KEY = 'adm';
const rootDir = path.resolve(__dirname, '..');
const publicDir = path.resolve(rootDir, 'public');
const uploadRoot = env.XP_UPLOAD_ROOT || path.resolve(publicDir, 'uploads');
const STATIC_ASSET_CACHE_CONTROL = 'public, max-age=2592000, stale-while-revalidate=86400';
const STATIC_ASSET_MAX_AGE_MS = 1000 * 60 * 60 * 24 * 30;
const STATIC_ASSET_FILE_RE = /\.(?:avif|gif|ico|jpe?g|mp4|png|svg|webp|woff2?)$/i;

const pgPool = new Pool({
  host: env.POSTGRES_HOST || '127.0.0.1',
  port: Number(env.POSTGRES_PORT || 5432),
  database: env.POSTGRES_DB || 'wimifarma_xp',
  user: env.POSTGRES_USER || 'wimifarma_xp',
  password: env.POSTGRES_PASSWORD || '',
  max: 10,
});

const corePgPool = new Pool({
  host: env.CORE_POSTGRES_HOST || '127.0.0.1',
  port: Number(env.CORE_POSTGRES_PORT || 5432),
  database: env.CORE_POSTGRES_DB || 'wimifarma_core',
  user: env.CORE_POSTGRES_USER || 'wimifarma_core',
  password: env.CORE_POSTGRES_PASSWORD || '',
  max: 4,
});

const app = express();
const PgSession = connectPgSimple(session);
const sessionMiddleware = session({
  name: 'WFXP',
  secret: SESSION_SECRET,
  store: new PgSession({
    pool: pgPool,
    tableName: 'xp_sessions',
    createTableIfMissing: true,
  }),
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    sameSite: 'lax',
    secure: 'auto',
    maxAge: 1000 * 60 * 60 * 10,
  },
});

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: XP_UPLOAD_MAX_BYTES,
    files: 1,
    fields: 24,
    parts: 25,
    fieldNameSize: 100,
    fieldSize: 4096,
  },
  fileFilter: (_req, file, callback) => {
    if (XP_UPLOAD_ALLOWED_MIME_TYPES.has(file.mimetype)) {
      callback(null, true);
      return;
    }
    callback(new Error('Envie uma imagem JPG, PNG ou WEBP.'));
  },
});

function normalizeBasePath(value: string): string {
  const clean = `/${value}`.replace(/\/+/g, '/').replace(/\/$/, '');
  return clean === '' ? '/xp' : clean;
}

function requireCorePgPool(feature: string): pg.Pool {
  void feature;
  return corePgPool;
}

function e(value: unknown): string {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

function setStaticAssetCacheHeaders(res: Response, filePath: string): void {
  if (!STATIC_ASSET_FILE_RE.test(filePath)) return;
  res.removeHeader('Pragma');
  res.setHeader('Cache-Control', STATIC_ASSET_CACHE_CONTROL);
  res.setHeader('Expires', new Date(Date.now() + STATIC_ASSET_MAX_AGE_MS).toUTCString());
}

function cleanText(value: unknown, limit: number): string {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, limit);
}

function normalizeUsername(value: unknown): string {
  return String(value || '').replace(/\s+/g, ' ').trim().toLowerCase();
}

function normalizeHash(hash: unknown): string {
  return String(hash || '').replace(/^\$2y\$/, '$2a$');
}

function numeric(value: unknown): number {
  return Number(value || 0) || 0;
}

function userPublic(row: CoreUserRow): User {
  return {
    id: Number(row.id),
    username: String(row.username),
    role: String(row.role || 'user'),
  };
}

function managerCanManage(user: User | null | undefined): boolean {
  if (!user) return false;
  const username = normalizeUsername(user.username);
  const role = normalizeUsername(user.role);
  return username === 'adm' || role === 'admin' || role === 'gerente';
}

async function canAccessModule(user: User, moduleKey: string): Promise<boolean> {
  const username = normalizeUsername(user.username);
  const role = normalizeUsername(user.role);
  if (username === 'adm' || role === 'admin') return true;
  const result = await corePgPool.query<{ permission_count: string; can_access: boolean }>(
    `SELECT COUNT(*)::text AS permission_count,
            COALESCE(BOOL_OR(module_key = $2 AND can_access = TRUE), FALSE) AS can_access
       FROM core_user_module_permissions
      WHERE user_id = $1`,
    [user.id, moduleKey],
  );
  const row = result.rows[0];
  const explicitCount = Number(row?.permission_count || 0);
  return explicitCount === 0 ? true : row?.can_access === true;
}

function ensureManager(user: User): void {
  if (!managerCanManage(user)) {
    throw new Error('Seu usuario nao tem permissao para alimentar o XP.');
  }
}

function ensureCsrf(req: Request): string {
  if (!req.session.csrfToken) {
    req.session.csrfToken = crypto.randomBytes(24).toString('hex');
  }
  return req.session.csrfToken;
}

function csrfField(req: Request): string {
  return `<input type="hidden" name="csrf_token" value="${e(ensureCsrf(req))}">`;
}

function csrfMatches(req: Request): boolean {
  const expected = req.session.csrfToken || '';
  const received = String(req.body?.csrf_token || req.get('x-csrf-token') || '');
  if (!expected || !received) return false;
  const expectedHash = crypto.createHash('sha256').update(expected).digest();
  const receivedHash = crypto.createHash('sha256').update(received).digest();
  return crypto.timingSafeEqual(expectedHash, receivedHash);
}

function setFlash(req: Request, type: Flash['type'], message: string): void {
  req.session.flash = { type, message };
}

function takeFlash(req: Request): Flash {
  const flash = req.session.flash || { type: '', message: '' };
  delete req.session.flash;
  return flash;
}

function loginRateIdentities(req: Request, username: string): Array<{ key: string; username: string | null; ipHash: string | null; limit: number }> {
  const normalized = String(username).trim().toLowerCase();
  const identity = /^[a-z0-9._@-]{1,80}$/.test(normalized) ? normalized : '-';
  const hash = (value: string) => crypto.createHash('sha256').update(value).digest('hex');
  const normalizeIp = (value: unknown): string => {
    const candidate = String(value || '').trim();
    if (!isIP(candidate) || candidate.includes('%')) return 'unknown';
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
    ['172.16.0.0', 12], ['192.168.0.0', 16], ['240.0.0.0', 4]] as const) trusted.addSubnet(address, prefix, 'ipv4');
  for (const [address, prefix] of [['::', 128], ['::1', 128], ['100::', 64], ['fc00::', 7], ['fe80::', 10]] as const) {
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

async function loginWaitSeconds(req: Request, username: string): Promise<number> {
  const identities = loginRateIdentities(req, username);
  const result = await corePgPool.query(
    'SELECT blocked_until FROM core_login_rate_limits WHERE rate_key = ANY($1::text[]) AND blocked_until > NOW()',
    [identities.map(identity => identity.key)],
  );
  return result.rows.reduce((wait: number, row: { blocked_until: Date | string }) =>
    Math.max(wait, Math.ceil((new Date(row.blocked_until).getTime() - Date.now()) / 1000)), 0);
}

async function registerLoginFailure(req: Request, username: string): Promise<void> {
  for (const identity of loginRateIdentities(req, username)) {
    await corePgPool.query(
      `INSERT INTO core_login_rate_limits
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
         updated_at = NOW()`,
      [identity.key, identity.username, identity.ipHash, identity.limit],
    );
  }
}

async function clearLoginRateLimit(req: Request, username: string): Promise<void> {
  await corePgPool.query('DELETE FROM core_login_rate_limits WHERE rate_key = ANY($1::text[])',
    [loginRateIdentities(req, username).slice(0, 2).map(identity => identity.key)]);
}

function safeReturnPath(value: unknown): string {
  const text = String(value || '').trim();
  if (!text || text.includes('://') || text.startsWith('//')) return '';
  try {
    const url = new URL(text, 'http://xp.local');
    const allowedPaths = new Set([BASE_PATH, `${BASE_PATH}/`, `${BASE_PATH}/index.php`]);
    if (!allowedPaths.has(url.pathname)) return '';
    return `${url.pathname}${url.search}`;
  } catch {
    return '';
  }
}

function loginRedirectTarget(req: Request): string {
  const target = safeReturnPath(req.session.returnTo);
  delete req.session.returnTo;
  return target || `${BASE_PATH}/`;
}

function monthContext(value: unknown): MonthContext {
  const input = String(value || '').trim();
  const today = todayDate();
  let year = Number(today.slice(0, 4));
  let month = Number(today.slice(5, 7));
  const match = input.match(/^(\d{4})-(\d{2})$/);
  if (match) {
    year = Number(match[1]);
    month = Number(match[2]);
  }
  if (month < 1 || month > 12 || year < 2020 || year > 2100) {
    year = Number(today.slice(0, 4));
    month = Number(today.slice(5, 7));
  }
  const start = new Date(Date.UTC(year, month - 1, 1));
  const end = new Date(Date.UTC(year, month, 0));
  const prev = new Date(Date.UTC(year, month - 2, 1));
  const next = new Date(Date.UTC(year, month, 1));
  return {
    month: `${year}-${String(month).padStart(2, '0')}`,
    start: start.toISOString().slice(0, 10),
    end: end.toISOString().slice(0, 10),
    label: `${String(month).padStart(2, '0')}/${year}`,
    prev: `${prev.getUTCFullYear()}-${String(prev.getUTCMonth() + 1).padStart(2, '0')}`,
    next: `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, '0')}`,
  };
}

function todayDate(): string {
  const formatter = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' });
  return formatter.format(new Date());
}

function brDate(value: unknown): string {
  const text = String(value || '').slice(0, 10);
  const match = text.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return match ? `${match[3]}/${match[2]}/${match[1]}` : '';
}

const XP_TRACK_NUMBER = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 0 });
function formatNumber(value: unknown): string {
  return XP_TRACK_NUMBER.format(numeric(value));
}

function formatPercent(value: unknown): string {
  return new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 0, maximumFractionDigits: 2 }).format(Number(value || 0)) + '%';
}

function centsToMoney(cents: number): string {
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(cents / 100);
}

function moneyToCents(value: unknown): number {
  if (typeof value === 'number') {
    return Math.max(0, Math.round(value * 100));
  }
  let clean = String(value || '').trim().replace(/R\$/gi, '').replace(/\s+/g, '');
  if (clean.includes(',') && clean.includes('.')) {
    clean = clean.replace(/\./g, '').replace(',', '.');
  } else if (clean.includes(',')) {
    clean = clean.replace(',', '.');
  }
  const number = Number.parseFloat(clean.replace(/[^0-9.-]/g, ''));
  return Number.isFinite(number) ? Math.max(0, Math.round(number * 100)) : 0;
}

function salesToPoints(amountCents: number): number {
  return Math.max(0, Math.round((amountCents * XP_POINTS_PER_THOUSAND_REAIS) / 100000));
}

function requiredForNextLevel(level: number): number {
  const normalized = Math.max(1, Math.floor(level));
  const extra = Math.pow(Math.max(0, normalized - 1), 1.55) * 14000;
  return Math.max(XP_FIRST_LEVEL_REQUIREMENT, Math.round(XP_FIRST_LEVEL_REQUIREMENT + extra));
}

function progressFromTotal(totalXp: number): Progress {
  let level = 1;
  let levelStart = 0;
  let remaining = Number.isFinite(totalXp) ? Math.max(0, Math.floor(totalXp)) : 0;
  let required = requiredForNextLevel(level);
  while (level < XP_MAX_LEVEL && remaining >= required) {
    remaining -= required;
    levelStart += required;
    level += 1;
    required = requiredForNextLevel(level);
  }
  const atMax = level === XP_MAX_LEVEL;
  return {
    level,
    is_max: atMax,
    next_level: atMax ? level : level + 1,
    level_start_xp: levelStart,
    next_level_total_xp: atMax ? levelStart : levelStart + required,
    progress_xp: atMax ? 0 : remaining,
    required_xp: atMax ? 0 : required,
    remaining_xp: atMax ? 0 : required - remaining,
    // Only the maximum level is full. Crossing any other threshold starts the next bar.
    percent: atMax ? 100 : Math.min(99.99, Math.round((remaining / required) * 10000) / 100),
  };
}

function employeeInitials(name: string): string {
  const parts = cleanText(name, 180).split(/\s+/).filter(Boolean);
  if (!parts.length) return 'XP';
  const first = parts[0]?.slice(0, 1) || 'X';
  const last = parts.length > 1 ? parts[parts.length - 1].slice(0, 1) : '';
  return `${first}${last}`.toUpperCase();
}

function photoUrl(photoPath: unknown): string {
  const value = String(photoPath || '');
  return /^\/xp\/uploads\/(funcionarios|adm)\/[a-zA-Z0-9._-]+\.(jpg|jpeg|png|webp)$/.test(value) ? value : '';
}


function levelTrackBounds(employees: EmployeeView[], first = 0): [number, number] {
  const target = Number.isInteger(first) && first >= 1 && first <= XP_MAX_LEVEL
    ? first : employees.reduce((max, employee) => Math.max(max, employee.progress.level), 1);
  if (target <= XP_TRACK_BASE_LEVELS) return [1, XP_TRACK_BASE_LEVELS];
  // Keep the long tail bounded after the five illustrated regions.
  const start = Math.floor((target - 1) / XP_TRACK_DYNAMIC_LEVELS) * XP_TRACK_DYNAMIC_LEVELS + 1;
  return [start, Math.min(start + XP_TRACK_DYNAMIC_LEVELS - 1, XP_MAX_LEVEL)];
}


function validateSaleDate(value: unknown): string {
  const text = String(value || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    throw new Error('Informe uma data valida para a venda.');
  }
  const date = new Date(`${text}T00:00:00-03:00`);
  const min = new Date('2020-01-01T00:00:00-03:00');
  const max = new Date(Date.now() + 36 * 60 * 60 * 1000);
  if (Number.isNaN(date.getTime()) || date < min || date > max) {
    throw new Error('A data da venda esta fora do periodo permitido.');
  }
  return text;
}

async function authenticate(username: string, password: string): Promise<User | null> {
  return authenticateCore(username, password);
}

async function authenticateCore(username: string, password: string): Promise<User | null> {
  const result = await requireCorePgPool('auth').query<CoreUserRow>(
    `SELECT id::text, username, password_hash, role, active
       FROM core_users
      WHERE username_normalized = $1 AND active = true
      LIMIT 1`,
    [normalizeUsername(username)],
  );
  const user = result.rows[0];
  if (!user) return null;
  let ok = false;
  if (user.password_hash) {
    ok = await bcrypt.compare(password, normalizeHash(user.password_hash));
  }
  return ok ? userPublic(user) : null;
}

async function currentUser(user: User | undefined): Promise<User | null> {
  if (!user) return null;
  const result = await requireCorePgPool('current user').query<CoreUserRow>(
    `SELECT id::text, username, password_hash, role, active
       FROM core_users
      WHERE id = $1 AND active = true
      LIMIT 1`,
    [user.id],
  );
  const row = result.rows[0];
  return row ? userPublic(row) : null;
}

function hasHomeSsoCookie(req: Request): boolean {
  return /(?:^|;\s*)WFHOME_SSO=/.test(String(req.get('cookie') || ''));
}

async function homeSsoUsername(req: Request): Promise<string | null> {
  const cookie = String(req.get('cookie') || '');
  if (!HOME_SSO_INTERNAL_URL || !hasHomeSsoCookie(req)) return null;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), HOME_SSO_TIMEOUT_MS);
  try {
    const response = await fetch(HOME_SSO_INTERNAL_URL, { headers: { cookie }, signal: controller.signal });
    if (!response.ok) return null;
    const data = (await response.json()) as { ok?: boolean; username?: unknown };
    const username = normalizeUsername(data.username);
    return data.ok && username ? username : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

async function userByHomeSso(req: Request): Promise<User | null> {
  const username = await homeSsoUsername(req);
  if (!username) return null;
  const result = await requireCorePgPool('home sso').query<CoreUserRow>(
    `SELECT id::text, username, password_hash, role, active
       FROM core_users
      WHERE username_normalized = $1 AND active = true
      LIMIT 1`,
    [username],
  );
  const row = result.rows[0];
  return row ? userPublic(row) : null;
}

function regenerateWithUser(req: Request, user: User): Promise<void> {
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

async function resolveSessionUser(req: Request): Promise<User | null> {
  const homeUser = await userByHomeSso(req);
  let user: User | null = null;
  if (hasHomeSsoCookie(req)) {
    if (homeUser) {
      if (!req.session.user || req.session.user.id !== homeUser.id) await regenerateWithUser(req, homeUser);
      req.session.authenticationSource = 'home';
      user = homeUser;
    }
  } else if (req.session.authenticationSource === 'direct') {
    user = await currentUser(req.session.user);
  }
  if (!user) delete req.session.user;
  if (user) req.session.user = user;
  return user;
}

async function requireUser(req: Request, res: Response): Promise<User | null> {
  const user = await resolveSessionUser(req);
  if (!user) {
    req.session.returnTo = req.originalUrl;
    res.redirect('/');
    return null;
  }
  if (!(await canAccessModule(user, 'xp'))) {
    res.redirect('/');
    return null;
  }
  req.session.user = user;
  return user;
}

async function logCoreAudit(userId: number | null, action: string, entityType: string, entityId: string | null, detail: string): Promise<void> {
  if (!corePgPool) return;
  try {
    await corePgPool.query(
      `INSERT INTO core_audit_logs (actor_user_id, action, entity_type, entity_id, detail, metadata)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb)`,
      [userId, action, entityType, entityId, cleanText(detail, 255), JSON.stringify({ service: SERVICE_NAME })],
    );
  } catch (error) {
    console.warn('[xp] failed to write core audit log', error);
  }
}

async function auditPg(action: string, entityType: string, entityId: string | null, summary: string, actorUserId: number | null, client: pg.Pool | pg.PoolClient = pgPool): Promise<void> {
  await client.query(
    'INSERT INTO xp_audit_events (actor_user_id, action, entity_type, entity_id, summary) VALUES ($1, $2, $3, $4, $5)',
    [actorUserId, action, entityType, entityId, cleanText(summary, 255)],
  );
}

async function syncCoreUsersFromXpEmployee(employeeId: number, employeeName: string, actorUserId: number | null): Promise<void> {
  const safeName = cleanText(employeeName, 180);
  if (employeeId <= 0 || !safeName) return;
  let client: pg.PoolClient | undefined;
  try {
    client = await corePgPool.connect();
    await client.query('BEGIN');
    await client.query(
      'UPDATE core_user_xp_links SET xp_employee_name = $2, updated_at = NOW() WHERE xp_employee_id = $1',
      [employeeId, safeName],
    );
    const updated = await client.query<{ id: string }>(
      `UPDATE core_users u
          SET display_name = $2,
              updated_at = NOW()
         FROM core_user_xp_links l
        WHERE l.user_id = u.id
          AND l.xp_employee_id = $1
          AND u.active = true
        RETURNING u.id::text`,
      [employeeId, safeName],
    );
    for (const row of updated.rows) {
      await client.query(
        `INSERT INTO core_user_audit_events (actor_user_id, target_user_id, action, summary, metadata)
         VALUES ($1, $2, $3, $4, $5::jsonb)`,
        [
          actorUserId,
          Number(row.id),
          'xp_sincronizou_usuario',
          cleanText(`Nome sincronizado pelo modulo XP: ${safeName}.`, 500),
          JSON.stringify({ service: SERVICE_NAME, xp_employee_id: employeeId }),
        ],
      );
    }
    await client.query(
      `INSERT INTO core_audit_logs (actor_user_id, action, entity_type, entity_id, detail, metadata)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb)`,
      [actorUserId, 'xp_sincronizou_usuario', 'xp_employee', String(employeeId),
        cleanText(`Nome XP sincronizado com Usuarios: ${safeName}.`, 255), JSON.stringify({ service: SERVICE_NAME })],
    );
    await client.query('COMMIT');
  } catch (error) {
    if (client) await client.query('ROLLBACK').catch(() => undefined);
    console.warn('[xp] failed to sync linked core users', error);
    throw new Error('Dados salvos no XP, mas a sincronizacao do nome com Usuarios falhou. Confira o vinculo e tente salvar novamente.');
  } finally {
    client?.release();
  }
}

async function ensureSchema(): Promise<void> {
  await pgPool.query(`
    CREATE TABLE IF NOT EXISTS xp_employees (
      id BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
      legacy_mysql_id BIGINT UNIQUE,
      name VARCHAR(180) NOT NULL,
      photo_path VARCHAR(255),
      status TEXT NOT NULL DEFAULT 'ativo' CHECK (status IN ('ativo', 'inativo')),
      system_key VARCHAR(32) UNIQUE,
      created_by INTEGER,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ,
      deleted_at TIMESTAMPTZ
    )
  `);
  await pgPool.query('CREATE INDEX IF NOT EXISTS xp_employees_status_name_idx ON xp_employees (status, name)');
  await pgPool.query('CREATE INDEX IF NOT EXISTS xp_employees_created_at_idx ON xp_employees (created_at)');
  await pgPool.query(`
    CREATE TABLE IF NOT EXISTS xp_sales (
      id BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
      legacy_mysql_id BIGINT UNIQUE,
      employee_id BIGINT NOT NULL REFERENCES xp_employees(id) ON UPDATE CASCADE,
      sale_date DATE NOT NULL,
      amount_cents BIGINT NOT NULL CHECK (amount_cents >= 0),
      xp_points BIGINT NOT NULL CHECK (xp_points >= 0),
      note VARCHAR(255),
      source TEXT,
      source_entity_id TEXT,
      created_by INTEGER,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      deleted_at TIMESTAMPTZ,
      deleted_by INTEGER
    )
  `);
  await pgPool.query('ALTER TABLE xp_sales ADD COLUMN IF NOT EXISTS source TEXT');
  await pgPool.query('ALTER TABLE xp_sales ADD COLUMN IF NOT EXISTS source_entity_id TEXT');
  await pgPool.query('CREATE INDEX IF NOT EXISTS xp_sales_employee_date_idx ON xp_sales (employee_id, sale_date)');
  await pgPool.query('CREATE INDEX IF NOT EXISTS xp_sales_date_idx ON xp_sales (sale_date)');
  await pgPool.query('CREATE INDEX IF NOT EXISTS xp_sales_active_date_idx ON xp_sales (deleted_at, sale_date)');
  await pgPool.query('CREATE INDEX IF NOT EXISTS xp_sales_active_employee_date_idx ON xp_sales (deleted_at, employee_id, sale_date)');
  await pgPool.query(`CREATE UNIQUE INDEX IF NOT EXISTS idx_xp_sales_source_entity
    ON xp_sales(source, source_entity_id)
    WHERE source IS NOT NULL AND source_entity_id IS NOT NULL`);
  await pgPool.query(`
    CREATE TABLE IF NOT EXISTS xp_settings (
      setting_key VARCHAR(80) PRIMARY KEY,
      setting_value TEXT,
      updated_by INTEGER,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pgPool.query(`
    CREATE TABLE IF NOT EXISTS xp_audit_events (
      id BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
      actor_user_id BIGINT,
      action VARCHAR(80) NOT NULL,
      entity_type VARCHAR(80),
      entity_id TEXT,
      summary VARCHAR(255) NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pgPool.query('CREATE INDEX IF NOT EXISTS xp_audit_events_created_idx ON xp_audit_events (created_at DESC)');
  await fs.mkdir(path.join(uploadRoot, 'funcionarios'), { recursive: true });
  await fs.mkdir(path.join(uploadRoot, 'adm'), { recursive: true });
}

async function settingGet(key: string, fallback = ''): Promise<string> {
  const result = await pgPool.query<{ setting_value: string | null }>('SELECT setting_value FROM xp_settings WHERE setting_key = $1 LIMIT 1', [key]);
  return result.rows[0]?.setting_value || fallback;
}

async function settingSet(key: string, value: string | null, userId: number): Promise<void> {
  await pgPool.query(
    `INSERT INTO xp_settings (setting_key, setting_value, updated_by, updated_at)
     VALUES ($1, $2, $3, NOW())
     ON CONFLICT (setting_key) DO UPDATE SET
       setting_value = EXCLUDED.setting_value,
       updated_by = EXCLUDED.updated_by,
       updated_at = NOW()`,
    [cleanText(key, 80), value, userId],
  );
}

async function adminProfile(): Promise<{ photo_path: string }> {
  return { photo_path: photoUrl(await settingGet('adm_photo_path', '')) };
}

async function syncAdminEmployee(photoPath: string | null, userId: number | null): Promise<number> {
  const safePhoto = photoUrl(photoPath) || null;
  const existing = await pgPool.query<EmployeeRow>('SELECT * FROM xp_employees WHERE system_key = $1 LIMIT 1', [XP_ADMIN_SYSTEM_KEY]);
  let id = Number(existing.rows[0]?.id || 0);
  let adminName = cleanText(existing.rows[0]?.name, 180) || 'ADM';
  let adminPhoto = safePhoto || photoUrl(existing.rows[0]?.photo_path) || null;
  if (!id) {
    const namedAdm = await pgPool.query<EmployeeRow>("SELECT * FROM xp_employees WHERE UPPER(name) = 'ADM' ORDER BY id ASC LIMIT 1");
    id = Number(namedAdm.rows[0]?.id || 0);
    adminName = cleanText(namedAdm.rows[0]?.name, 180) || adminName;
    adminPhoto = safePhoto || photoUrl(namedAdm.rows[0]?.photo_path) || adminPhoto;
  }
  if (id > 0) {
    await pgPool.query(
      `UPDATE xp_employees
          SET name = $4,
              photo_path = $1,
              status = 'ativo',
              system_key = $2,
              deleted_at = NULL,
              updated_at = NOW()
        WHERE id = $3`,
      [adminPhoto, XP_ADMIN_SYSTEM_KEY, id, adminName],
    );
  } else {
    const inserted = await pgPool.query<{ id: string }>(
      "INSERT INTO xp_employees (name, photo_path, status, system_key, created_by) VALUES ($1, $2, 'ativo', $3, $4) RETURNING id",
      [adminName, adminPhoto, XP_ADMIN_SYSTEM_KEY, userId],
    );
    id = Number(inserted.rows[0].id);
  }
  return id;
}

async function listEmployees(context: MonthContext): Promise<EmployeeView[]> {
  const result = await pgPool.query<EmployeeRow>(
    `SELECT
        e.*,
        COALESCE(t.total_amount_cents, 0) AS total_amount_cents,
        COALESCE(t.total_xp, 0) AS total_xp,
        COALESCE(t.month_amount_cents, 0) AS month_amount_cents,
        COALESCE(t.month_xp, 0) AS month_xp
      FROM xp_employees e
      LEFT JOIN (
        SELECT employee_id, SUM(amount_cents) AS total_amount_cents, SUM(xp_points) AS total_xp,
               SUM(amount_cents) FILTER (WHERE sale_date BETWEEN $1::date AND $2::date) AS month_amount_cents,
               SUM(xp_points) FILTER (WHERE sale_date BETWEEN $1::date AND $2::date) AS month_xp
        FROM xp_sales
        WHERE deleted_at IS NULL
        GROUP BY employee_id
      ) t ON t.employee_id = e.id
      WHERE e.status = 'ativo' AND e.deleted_at IS NULL
      ORDER BY total_xp DESC, (e.system_key IS NOT DISTINCT FROM $3) ASC, e.name ASC, e.id ASC`,
    [context.start, context.end, XP_ADMIN_SYSTEM_KEY],
  );
  return result.rows.map((row, index) => {
    const isAdmin = row.system_key === XP_ADMIN_SYSTEM_KEY;
    const totalXp = numeric(row.total_xp);
    return {
      id: Number(row.id),
      legacy_mysql_id: row.legacy_mysql_id ? Number(row.legacy_mysql_id) : null,
      name: cleanText(row.name, 180) || (isAdmin ? 'ADM' : 'Funcionario'),
      photo_path: photoUrl(row.photo_path),
      is_admin: isAdmin,
      rank: index + 1,
      total_amount_cents: numeric(row.total_amount_cents),
      total_xp: totalXp,
      month_amount_cents: numeric(row.month_amount_cents),
      month_xp: numeric(row.month_xp),
      progress: progressFromTotal(totalXp),
    };
  });
}

async function findEmployee(id: number): Promise<EmployeeRow | null> {
  if (id <= 0) return null;
  const result = await pgPool.query<EmployeeRow>(
    "SELECT * FROM xp_employees WHERE id = $1 AND status = 'ativo' AND deleted_at IS NULL LIMIT 1",
    [id],
  );
  return result.rows[0] || null;
}

async function recentSales(limit = 10): Promise<SaleRow[]> {
  const safeLimit = Math.max(1, Math.min(50, limit));
  const result = await pgPool.query<SaleRow>(
    `SELECT s.*, s.sale_date::text AS sale_date, e.name AS employee_name
       FROM xp_sales s
       INNER JOIN xp_employees e ON e.id = s.employee_id
      WHERE s.deleted_at IS NULL
      ORDER BY s.sale_date DESC, s.created_at DESC, s.id DESC
      LIMIT $1`,
    [safeLimit],
  );
  return result.rows;
}

function summary(employees: EmployeeView[]): { employee_count: number; month_amount_cents: number; month_xp: number; total_xp: number; top_employee: EmployeeView | null } {
  return {
    employee_count: employees.length,
    month_amount_cents: employees.reduce((sum, employee) => sum + employee.month_amount_cents, 0),
    month_xp: employees.reduce((sum, employee) => sum + employee.month_xp, 0),
    total_xp: employees.reduce((sum, employee) => sum + employee.total_xp, 0),
    top_employee: employees[0] || null,
  };
}

async function xpLinkForUser(userId: number): Promise<{ id: number; name: string | null } | null> {
  if (!corePgPool || !Number.isSafeInteger(userId) || userId <= 0) return null;
  const link = await corePgPool.query<{ xp_employee_id: string | null; xp_employee_name: string | null }>(
    `SELECT xp_employee_id::text, xp_employee_name
       FROM core_user_xp_links
      WHERE user_id = $1
      LIMIT 1`,
    [userId],
  );
  const employeeId = Number(link.rows[0]?.xp_employee_id || 0);
  if (!Number.isSafeInteger(employeeId) || employeeId <= 0) return null;
  return { id: employeeId, name: link.rows[0].xp_employee_name || null };
}

async function linkedXpEmployeeId(userId: number): Promise<number | null> {
  return (await xpLinkForUser(userId))?.id ?? null;
}

async function linkedXpProfile(userId: number): Promise<Record<string, unknown> | null> {
  const link = await xpLinkForUser(userId);
  if (!link) return null;
  const context = monthContext(null);
  const result = await pgPool.query<LinkedXpProfileRow>(
    `WITH totals AS (
        SELECT employee_id, SUM(xp_points) AS total_xp,
               SUM(xp_points) FILTER (WHERE employee_id = $4 AND sale_date BETWEEN $1::date AND $2::date) AS month_xp
          FROM xp_sales
         WHERE deleted_at IS NULL
         GROUP BY employee_id
      ),
      ranked AS (
        SELECT e.id, e.name, e.photo_path, e.system_key, e.updated_at,
               COALESCE(t.total_xp, 0) AS total_xp,
               COALESCE(t.month_xp, 0) AS month_xp,
               ROW_NUMBER() OVER (ORDER BY COALESCE(t.total_xp, 0) DESC,
                   (e.system_key IS NOT DISTINCT FROM $3) ASC, e.name ASC, e.id ASC) AS rank
          FROM xp_employees e
          LEFT JOIN totals t ON t.employee_id = e.id
         WHERE e.status = 'ativo' AND e.deleted_at IS NULL
      )
      SELECT id::text, name, photo_path, system_key, updated_at::text, total_xp, month_xp, rank::text
        FROM ranked
       WHERE id = $4
       LIMIT 1`,
    [context.start, context.end, XP_ADMIN_SYSTEM_KEY, link.id],
  );

  const row = result.rows[0];
  if (!row) return null;
  const totalXp = numeric(row.total_xp);
  const isAdmin = row.system_key === XP_ADMIN_SYSTEM_KEY;
  return {
    id: Number(row.id),
    name: cleanText(row.name, 180) || (isAdmin ? 'ADM' : 'Funcionario'),
    photo_url: photoUrl(row.photo_path),
    is_admin: isAdmin,
    rank: Number(row.rank || 0),
    month_xp: numeric(row.month_xp),
    total_xp: totalXp,
    progress: progressFromTotal(totalXp),
    linked_name: link.name,
    updated_at: row.updated_at || null,
  };
}

async function uploadPhoto(file: Express.Multer.File | undefined, userId: number, folder = 'funcionarios', prefix = 'funcionario'): Promise<string | null> {
  if (!file) return null;
  if (file.size <= 0 || file.size > XP_UPLOAD_MAX_BYTES) {
    throw new Error('A foto precisa ter ate 3 MB.');
  }
  if (folder !== 'funcionarios' && folder !== 'adm') {
    throw new Error('Pasta de upload invalida.');
  }
  await photoPreview(file.buffer, 'avatar', true);
  const extension = parseSafeImageMetadata(file.buffer).type;
  const safePrefix = cleanText(prefix, 40).replace(/[^a-z0-9_-]+/gi, '-') || 'foto';
  const fileName = `${safePrefix}-${Math.max(0, userId)}-${new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14)}-${crypto.randomBytes(6).toString('hex')}.${extension}`;
  const targetDir = path.join(uploadRoot, folder);
  await fs.mkdir(targetDir, { recursive: true });
  try {
    await fs.writeFile(path.join(targetDir, fileName), file.buffer, { mode: 0o600, flag: 'wx' });
  } catch {
    throw new Error('Não foi possível salvar a foto. Tente novamente.');
  }
  return `${BASE_PATH}/uploads/${folder}/${fileName}`;
}

async function updateAdminProfile(nameValue: unknown, file: Express.Multer.File | undefined, userId: number): Promise<void> {
  const name = cleanText(nameValue, 180);
  if (!name) throw new Error('Informe o nome do ADM.');
  const uploaded = await uploadPhoto(file, userId, 'adm', 'adm');
  if (uploaded) {
    await settingSet('adm_photo_path', uploaded, userId);
  }
  const adminId = await syncAdminEmployee(uploaded || (await settingGet('adm_photo_path', '')), userId);
  const current = await findEmployee(adminId);
  const photoPath = uploaded || photoUrl(current?.photo_path) || null;
  await pgPool.query('UPDATE xp_employees SET name = $1, photo_path = $2, updated_at = NOW() WHERE id = $3', [name, photoPath, adminId]);
  await auditPg('xp_adm_perfil_atualizado', 'xp_employee', String(adminId), `Perfil ADM do XP atualizado: ${name}.`, userId);
  await syncCoreUsersFromXpEmployee(adminId, name, userId);
}

async function createEmployee(nameValue: unknown, file: Express.Multer.File | undefined, userId: number): Promise<number> {
  const name = cleanText(nameValue, 180);
  if (!name) throw new Error('Informe o nome do funcionario.');
  if (name.toUpperCase() === 'ADM') throw new Error('ADM ja existe como perfil reservado.');
  const photoPath = await uploadPhoto(file, userId);
  const inserted = await pgPool.query<{ id: string }>(
    'INSERT INTO xp_employees (name, photo_path, created_by) VALUES ($1, $2, $3) RETURNING id',
    [name, photoPath, userId],
  );
  const id = Number(inserted.rows[0].id);
  await auditPg('xp_funcionario_criado', 'xp_employee', String(id), `Funcionario XP criado: ${name}`, userId);
  return id;
}

async function updateEmployee(id: number, nameValue: unknown, file: Express.Multer.File | undefined, userId: number): Promise<void> {
  const employee = await findEmployee(id);
  if (!employee) throw new Error('Funcionario nao encontrado.');
  const isAdmin = employee.system_key === XP_ADMIN_SYSTEM_KEY;
  const name = cleanText(nameValue, 180);
  if (!name) throw new Error('Informe o nome do funcionario.');
  const photoPath = await uploadPhoto(file, userId, isAdmin ? 'adm' : 'funcionarios', isAdmin ? 'adm' : 'funcionario');
  if (isAdmin && photoPath) {
    await settingSet('adm_photo_path', photoPath, userId);
  }
  if (photoPath) {
    await pgPool.query('UPDATE xp_employees SET name = $1, photo_path = $2, updated_at = NOW() WHERE id = $3', [name, photoPath, id]);
  } else {
    await pgPool.query('UPDATE xp_employees SET name = $1, updated_at = NOW() WHERE id = $2', [name, id]);
  }
  const action = isAdmin ? 'xp_adm_perfil_atualizado' : 'xp_funcionario_editado';
  const description = isAdmin ? `Perfil ADM do XP atualizado: ${name}.` : `Funcionario XP editado: ${name}`;
  await auditPg(action, 'xp_employee', String(id), description, userId);
  await syncCoreUsersFromXpEmployee(id, name, userId);
}

async function deactivateEmployee(id: number, userId: number): Promise<void> {
  const client = await pgPool.connect();
  try {
    await client.query('BEGIN');
    const current = await client.query<EmployeeRow>("SELECT * FROM xp_employees WHERE id = $1 AND status = 'ativo' AND deleted_at IS NULL FOR UPDATE", [id]);
    const employee = current.rows[0];
    if (!employee) throw new Error('Funcionario nao encontrado.');
    if (employee.system_key === XP_ADMIN_SYSTEM_KEY) throw new Error('O ADM e um perfil protegido e nao pode ser excluido.');
    await client.query("UPDATE xp_employees SET status = 'inativo', deleted_at = NOW(), updated_at = NOW() WHERE id = $1", [id]);
    await auditPg('xp_funcionario_inativado', 'xp_employee', String(id), `Funcionario XP inativado: ${employee.name}`, userId, client);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function createSale(employeeId: number, saleDateValue: unknown, amountValue: unknown, noteValue: unknown, userId: number, tokenValue: unknown): Promise<number> {
  const token = String(tokenValue || '').toLowerCase();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(token)) {
    throw new Error('Formulario de venda expirado. Atualize a pagina antes de lancar o XP.');
  }
  const saleDate = validateSaleDate(saleDateValue);
  const amountCents = moneyToCents(amountValue);
  if (amountCents <= 0) throw new Error('Informe um valor de venda maior que zero.');
  const xpPoints = salesToPoints(amountCents);
  const note = cleanText(noteValue, 220);
  const client = await pgPool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`xp:manual_sale:${token}`]);
    const previous = await client.query<SaleRow>("SELECT *, sale_date::text AS sale_date FROM xp_sales WHERE source = 'manual_sale' AND source_entity_id = $1", [token]);
    const sale = previous.rows[0];
    if (sale) {
      if (Number(sale.employee_id) !== employeeId || sale.sale_date !== saleDate || Number(sale.amount_cents) !== amountCents
          || Number(sale.xp_points) !== xpPoints || (sale.note || '') !== note || Number(sale.created_by) !== userId) {
        throw new Error('Este formulario ja foi usado para outro lancamento. Atualize a pagina.');
      }
      if (sale.deleted_at) throw new Error('Este lancamento ja foi cancelado. Atualize a pagina para criar outro.');
      await client.query('COMMIT');
      return Number(sale.id);
    }
    const employee = await client.query<EmployeeRow>("SELECT * FROM xp_employees WHERE id = $1 AND status = 'ativo' AND deleted_at IS NULL FOR UPDATE", [employeeId]);
    if (!employee.rows[0]) throw new Error('Escolha um funcionario ativo.');
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO xp_sales (employee_id, sale_date, amount_cents, xp_points, note, created_by, source, source_entity_id)
       VALUES ($1, $2::date, $3, $4, $5, $6, 'manual_sale', $7) RETURNING id`,
      [employeeId, saleDate, amountCents, xpPoints, note || null, userId, token],
    );
    const id = Number(inserted.rows[0].id);
    await auditPg('xp_venda_lancada', 'xp_sale', String(id), `Venda XP lancada: ${centsToMoney(amountCents)} = ${formatNumber(xpPoints)} XP.`, userId, client);
    await client.query('COMMIT');
    return id;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function deleteSale(id: number, userId: number): Promise<void> {
  if (id <= 0) throw new Error('Lancamento invalido.');
  const client = await pgPool.connect();
  try {
    await client.query('BEGIN');
    const updated = await client.query<SaleRow>(
      "UPDATE xp_sales SET deleted_at = NOW(), deleted_by = $1 WHERE id = $2 AND deleted_at IS NULL AND source IS DISTINCT FROM 'ponto_punch' AND source IS DISTINCT FROM 'home_task' RETURNING *",
      [userId, id],
    );
    const sale = updated.rows[0];
    if (!sale) throw new Error('Lancamento nao encontrado.');
    await auditPg('xp_venda_cancelada', 'xp_sale', String(id), 'Lancamento XP cancelado.', userId, client);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function postgresStats(): Promise<Record<string, unknown>> {
  const result = await pgPool.query<{
    employees_total: string;
    employees_active: string;
    sales_total: string;
    sales_active: string;
    amount_cents_active: string | null;
    xp_points_active: string | null;
    settings_total: string;
  }>(`
    SELECT
      (SELECT COUNT(*) FROM xp_employees) AS employees_total,
      (SELECT COUNT(*) FROM xp_employees WHERE status = 'ativo' AND deleted_at IS NULL) AS employees_active,
      (SELECT COUNT(*) FROM xp_sales WHERE source IS DISTINCT FROM 'ponto_punch' AND source IS DISTINCT FROM 'home_task') AS sales_total,
      (SELECT COUNT(*) FROM xp_sales WHERE deleted_at IS NULL AND source IS DISTINCT FROM 'ponto_punch' AND source IS DISTINCT FROM 'home_task') AS sales_active,
      (SELECT COALESCE(SUM(amount_cents), 0) FROM xp_sales WHERE deleted_at IS NULL) AS amount_cents_active,
      (SELECT COALESCE(SUM(xp_points), 0) FROM xp_sales WHERE deleted_at IS NULL) AS xp_points_active,
      (SELECT COUNT(*) FROM xp_settings) AS settings_total
  `);
  return result.rows[0] || {};
}

async function coreAuthHealth(): Promise<Record<string, unknown>> {
  const state: Record<string, unknown> = { provider: 'core' };
  const started = Date.now();
  try {
    const result = await corePgPool.query<{ users: string }>('SELECT COUNT(*)::text AS users FROM core_users WHERE active = true');
    state.coreReachable = true;
    state.users = Number(result.rows[0]?.users || 0);
    state.coreLatencyMs = Date.now() - started;
  } catch (error) {
    state.coreReachable = false;
    state.error = error instanceof Error ? error.message : String(error);
  }
  return state;
}

function renderLogin(req: Request, error = ''): string {
  return `<!doctype html>
<html lang="pt-BR">
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>XP - Wimifarma</title>
    <link rel="icon" type="image/png" href="/cashback/favicon.png">
    <link rel="stylesheet" href="${BASE_PATH}/styles.css?v=20261228ilhas">
    <script src="${BASE_PATH}/login-runner.js?v=20260522a" defer></script>
</head>
<body class="xp-login-body">
    <img class="xp-login-runner" src="/cashback/gato-hapy.gif" alt="" aria-hidden="true" data-login-runner>
    <main class="xp-login-card">
        <img class="xp-login-logo" src="/cashback/logo-wimifarma.svg" alt="Wimifarma">
        <h1>Entrar no XP</h1>
        <p>Acompanhe os níveis e o progresso da equipe.</p>
        ${error ? `<div class="xp-alert error">${e(error)}</div>` : ''}
        <form method="post" class="xp-login-form">
            ${csrfField(req)}
            <label>
                <span>Usuário</span>
                <input type="text" name="username" required autofocus autocomplete="username" value="${e(req.body?.username || '')}">
            </label>
            <label>
                <span>Senha</span>
                <input type="password" name="password" required autocomplete="current-password">
            </label>
            <button type="submit" class="xp-btn xp-btn-primary">Entrar</button>
        </form>
    </main>
</body>
</html>`;
}


function renderMain(req: Request, user: User, data: { employees: EmployeeView[]; adminProfile: { photo_path: string }; recentSales: SaleRow[]; context: MonthContext; activeTab: 'trilha' | 'configuracoes'; flash: Flash; trail: string }): string {
  const canManage = managerCanManage(user);
  const { employees, adminProfile, context, activeTab, flash } = data;
  const sum = summary(employees);
  const trailUrl = `${BASE_PATH}/?tab=trilha&month=${encodeURIComponent(context.month)}`;
  const settingsUrl = `${BASE_PATH}/?tab=configuracoes&month=${encodeURIComponent(context.month)}`;
  return `<!doctype html>
<html lang="pt-BR">
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>XP - Wimifarma</title>
    <link rel="icon" type="image/png" href="/cashback/favicon.png">
    <link rel="stylesheet" href="${BASE_PATH}/styles.css?v=20261228ilhas">
    <link rel="stylesheet" href="/miauw/widget.css?v=20260610-miauby-video">
    <script src="${BASE_PATH}/app.js?v=20261228ilhas" defer></script>
    <script src="/miauw/widget.js?v=20261228ilhas" defer></script>
</head>
<body class="xp-app-body ${activeTab === 'trilha' ? 'is-trail-view' : 'is-settings-view'}">
    <header class="xp-topbar">
        <a class="xp-brand" href="/">
            <img src="/cashback/logo-wimifarma.svg" alt="Wimifarma">
            <strong>XP</strong>
        </a>
        <nav class="xp-section-tabs" aria-label="Abas XP">
            <a class="${activeTab === 'trilha' ? 'is-active' : ''}" href="${e(trailUrl)}" ${activeTab === 'trilha' ? 'aria-current="page"' : ''}>Trilha</a>
            <a class="${activeTab === 'configuracoes' ? 'is-active' : ''}" href="${e(settingsUrl)}" ${activeTab === 'configuracoes' ? 'aria-current="page"' : ''}>Configura&ccedil;&otilde;es</a>
        </nav>
        <nav class="xp-nav" aria-label="Navegacao">
            <a href="/">Home</a>
        </nav>
    </header>

    <main class="xp-page ${activeTab === 'trilha' ? 'is-trail-view' : 'is-settings-view'}" data-miauby-screen-object="modulo xp" data-miauby-screen-label="Modulo XP: ${e(sum.employee_count)} jogador(es)">
        ${activeTab === 'trilha' ? data.trail : `
        <section class="xp-hero xp-settings-only">
            <div><h1>Equipe XP</h1></div>
            <form class="xp-month" method="get">
                <input type="hidden" name="tab" value="configuracoes">
                <label>
                    <span>Mês</span>
                    <input type="month" name="month" value="${e(context.month)}">
                </label>
                <button type="submit" class="xp-btn">Ver</button>
            </form>
        </section>
        ${flash.message ? `<div class="xp-alert xp-settings-only ${e(flash.type)}">${e(flash.message)}</div>` : ''}
        <section class="xp-summary-grid xp-settings-only" aria-label="Resumo XP">
            <article><span>Jogadores</span><strong>${e(sum.employee_count)}</strong></article>
            <article><span>XP do mês</span><strong>${e(formatNumber(sum.month_xp))}</strong></article>
            <article><span>XP total</span><strong>${e(formatNumber(sum.total_xp))}</strong></article>
        </section>
        ${canManage ? renderAdmin(req, employees, adminProfile) : ''}
        ${renderEmployees(req, employees, canManage)}
        ${canManage ? renderRecent(req, data.recentSales) : ''}`}
    </main>
</body>
</html>`;
}

function renderAdmin(req: Request, employees: EmployeeView[], adminProfile: { photo_path: string }): string {
  const adminEmployee = employees.find((employee) => employee.is_admin);
  const adminName = adminEmployee?.name || 'ADM';
  return `<section class="xp-admin-grid xp-settings-only" aria-label="Administracao XP">
    <article class="xp-admin-card xp-admin-profile-card">
      <h2>Perfil do administrador</h2>
      <div class="xp-admin-avatar">${photoUrl(adminProfile.photo_path) ? `<img src="${e(adminProfile.photo_path)}?size=avatar" alt="Foto ADM XP" loading="lazy" decoding="async">` : '<span>ADM</span>'}</div>
      <form method="post" enctype="multipart/form-data" class="xp-form">
        ${csrfField(req)}
        <input type="hidden" name="action" value="update_admin_profile">
        <label><span>Seu nome</span><input type="text" name="name" maxlength="180" value="${e(adminName)}" required></label>
        <label><span>Sua foto</span><input type="file" name="photo" accept="image/jpeg,image/png,image/webp" data-xp-photo-input><small>JPG, PNG ou WebP de até 3 MB.</small></label>
        <div class="xp-photo-preview" hidden data-xp-photo-preview></div>
        <button type="submit" class="xp-btn xp-btn-primary">Salvar ADM</button>
      </form>
    </article>
    <article class="xp-admin-card">
      <h2>Novo funcionário</h2>
      <form method="post" enctype="multipart/form-data" class="xp-form">
        ${csrfField(req)}
        <input type="hidden" name="action" value="create_employee">
        <label><span>Nome</span><input type="text" name="name" maxlength="180" required placeholder="Nome do atendente"></label>
        <label><span>Foto</span><input type="file" name="photo" accept="image/jpeg,image/png,image/webp" data-xp-photo-input><small>JPG, PNG ou WebP de até 3 MB.</small></label>
        <div class="xp-photo-preview" hidden data-xp-photo-preview></div>
        <button type="submit" class="xp-btn xp-btn-primary">Adicionar</button>
      </form>
    </article>
    <article class="xp-admin-card xp-admin-card-wide">
      <h2>XP por vendas</h2>
      <form method="post" class="xp-form xp-form-sale">
        ${csrfField(req)}
        <input type="hidden" name="action" value="create_sale">
        <input type="hidden" name="sale_token" value="${crypto.randomUUID()}">
        <label><span>Funcionário</span><select name="employee_id" required><option value="">Escolha</option>${employees
          .map((employee) => {
            const label = employee.is_admin ? `${employee.name} (ADM)` : employee.name;
            return `<option value="${e(employee.id)}">${e(label)}</option>`;
          })
          .join('')}</select></label>
        <label><span>Data</span><input type="date" name="sale_date" value="${e(todayDate())}" required></label>
        <label><span>Valor em R$</span><input type="text" name="amount" inputmode="decimal" required placeholder="1.000,00"></label>
        <label class="xp-form-note"><span>Observação</span><input type="text" name="note" maxlength="220" placeholder="Opcional"></label>
        <button type="submit" class="xp-btn xp-btn-primary">Gerar XP</button>
      </form>
      <p class="xp-admin-hint">Exemplo: R$ 1.000,00 gera ${e(formatNumber(XP_POINTS_PER_THOUSAND_REAIS))} XP.</p>
    </article>
  </section>`;
}

function renderAvatar(player: EmployeeView): string {
  const photo = photoUrl(player.photo_path);
  return `<span class="xp-portrait" aria-hidden="true"><span>${e(employeeInitials(player.name))}</span>${photo ? `<img src="${e(photo)}?size=avatar" alt="" decoding="async">` : ''}</span>`;
}

function renderTrail(employees: EmployeeView[], month: string, viewer: number | null, playerId: number, start: number, end: number, version: string): string {
  const selected = employees.find((p) => p.id === playerId) || employees[0];
  if (!selected) return '<section class="xp-empty"><h1>Trilha XP</h1><p>Não há jogadores ativos.</p></section>';
  const progress = selected.progress;
  const byLevel = new Map<number, EmployeeView[]>();
  for (const person of employees) {
    const group = byLevel.get(person.progress.level) || [];
    group.push(person);
    byLevel.set(person.progress.level, group);
  }
  const route = `${BASE_PATH}/?tab=trilha&month=${encodeURIComponent(month)}`;
  const roster = employees.map((player) => {
    const p = player.progress;
    return `<a class="xp-game-player" href="${e(route)}&amp;player=${player.id}" data-xp-focus-employee="${player.id}"
        aria-current="${player.id === selected.id}" data-level="${p.level}" data-percent="${p.percent}" data-total="${player.total_xp}"
        data-month="${player.month_xp}" data-left="${p.remaining_xp}" data-max="${p.is_max}" data-required="${p.required_xp}"
        data-earned="${p.progress_xp}" data-name="${e(player.name)}" data-rank="${player.rank}" data-photo="${e(photoUrl(player.photo_path))}">
        <b class="xp-place">#${player.rank}</b>${renderAvatar(player)}
        <span class="xp-game-info">
          <strong>${e(player.name)}${player.id === viewer ? '<small>Você</small>' : ''}</strong>
          <span>Nível ${p.level} · ${formatNumber(player.total_xp)} XP</span>
          <i class="xp-gauge" style="--fill:${p.percent}%"></i>
        </span>
      </a>`;
  }).join('');
  const regions: string[] = [];
  const shortcuts: string[] = [];
  const icon = (mark: number) => `<svg viewBox="0 0 64 64" aria-hidden="true"><use href="/xp/assets/tesouros.svg?v=1#m${mark}"/></svg>`;
  let threshold = 0;
  for (let i = 1; i < start; i++) threshold += requiredForNextLevel(i);
  for (let first = start; first <= end; first += XP_TRACK_DYNAMIC_LEVELS) {
    const index = Math.floor((first - 1) / XP_TRACK_DYNAMIC_LEVELS);
    const region = XP_TRACK_REGIONS[index % XP_TRACK_REGIONS.length];
    const last = Math.min(end, first + XP_TRACK_DYNAMIC_LEVELS - 1);
    const levels: string[] = [];
    for (let level = first; level <= last; level++) {
      const group = byLevel.get(level) || [];
      const mark = (level - 1) % XP_TRACK_BASE_LEVELS + 1;
      const name = level % 5 === 0 ? region.marks[Math.floor((level - first) / 5)] : '';
      const label = `Nível ${level}${name ? ' · ' + name : ''}`;
      const island = name ? 'platform' : region.id + (level % 3 === 0 ? '-alt' : '');
      levels.push(`<button type="button" class="xp-level xp-level-${name ? 'landmark' : 'block'}" data-xp-level="${level}" data-threshold="${threshold}"
          ${name ? `data-landmark="${name}" title="${label}"` : ''} aria-label="${label}, ${formatNumber(threshold)} XP${group.length ? ', ' + e(group.map(p => p.name).join(', ')) : ''}">
          <span class="xp-island">
            <svg class="xp-base" viewBox="0 0 96 88" aria-hidden="true"><use href="/xp/assets/marcos.svg?v=3#${island}"/></svg>
            ${name ? `<span class="xp-treasure">${icon(mark)}</span>` : ''}
            ${group.length ? `<span class="xp-visitors">${group.slice(0, 2).map(renderAvatar).join('')}${group.length > 2 ? `<b>+${group.length - 2}</b>` : ''}</span>` : ''}
          </span>
          <span class="xp-level-label">${level >= 1000 ? 'Nv.' : 'Nível'} ${level}</span>
        </button>`);
      threshold += requiredForNextLevel(level);
    }
    const id = 'xp-regiao-' + first;
    const range = `Níveis ${first} a ${last}`;
    shortcuts.push(`<a href="#${id}" data-xp-jump aria-label="${region.name}, ${range}" title="${region.name} · ${range}">${icon((first - 1) % XP_TRACK_BASE_LEVELS + 5)}<span>${region.short}</span></a>`);
    regions.push(`<section class="xp-region xp-region-${region.id}" id="${id}" aria-labelledby="${id}-title">
      <div class="xp-sky" aria-hidden="true"></div>
      <h2 id="${id}-title">
        <svg class="xp-traveler" viewBox="0 0 48 40" aria-hidden="true"><use href="/xp/assets/viajantes.svg?v=1#${region.id}"/></svg>
        <b>${String(index + 1).padStart(2, '0')}</b><span>${region.name}</span><small>${range}</small>
      </h2>
      <div class="xp-track" data-xp-track>
        <svg class="xp-route" aria-hidden="true" preserveAspectRatio="none"><polyline/><polyline/><polyline/></svg>
        ${levels.join('')}
      </div>
    </section>`);
  }
  const go = (first: number) => e(`${route}&player=${selected.id}&start=${first}`);
  const sum = summary(employees);
  return `<section class="xp-world" data-xp-world data-version="${version}" data-viewer="${viewer || 0}" data-selected="${selected.id}" aria-label="Trilha de níveis">
    <div class="xp-hud">
      <div class="xp-identity">
        <button type="button" class="xp-enlarge" data-xp-enlarge aria-label="Ampliar foto" ${photoUrl(selected.photo_path) ? '' : 'disabled'}>${renderAvatar(selected)}</button>
        <div><span data-xp-rank>#${selected.rank} no ranking</span><h1 data-xp-name>${e(selected.name)}</h1></div>
      </div>
      <div class="xp-goal">
        <div><strong data-xp-current>Nível ${progress.level}</strong><b data-xp-percent>${formatPercent(progress.percent)}</b></div>
        <div class="xp-gauge" role="progressbar" aria-label="Progresso no nível" aria-valuenow="${progress.percent}" style="--fill:${progress.percent}%"></div>
        <div><span data-xp-remaining>${progress.is_max ? 'Nível máximo' : `Faltam ${formatNumber(progress.remaining_xp)} XP para o nível ${progress.next_level}`}</span><span data-xp-earned></span></div>
      </div>
      <div class="xp-totals">
        <div><span>XP do mês</span><strong data-xp-month>${formatNumber(selected.month_xp)}</strong></div>
        <div><span>XP total</span><strong data-xp-total>${formatNumber(selected.total_xp)}</strong></div>
      </div>
    </div>
    <div class="xp-mapbar">
      <nav aria-label="Regiões da trilha">${shortcuts.join('')}</nav>
      <div class="xp-map-actions">
        <a href="${e(route)}" data-xp-return aria-label="Meu nível" title="Meu nível" ${!viewer ? 'hidden' : ''}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3"/><path d="M12 0v5m0 14v5M0 12h5m14 0h5"/></svg><span>Meu nível</span></a>
        <a href="#xp-ranking" aria-label="Ranking" title="Ranking"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M7 3h10v6a5 5 0 0 1-10 0zM7 5H2q0 7 6 7m9-7h5q0 7-6 7m-4 2v6m-5 1h10"/></svg><span>Ranking</span></a>
        <button type="button" data-xp-motion aria-label="Pausar animações" title="Pausar animações" hidden>
          <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M5 4h5v16H5zm9 0h5v16h-5z"/><path d="M6 3v18l15-9z"/></svg>
        </button>
        <button type="button" data-xp-fullscreen aria-label="Tela cheia" title="Tela cheia" hidden>
          <svg viewBox="0 0 24 24" stroke="currentColor" stroke-width="2" fill="none" aria-hidden="true"><path d="M3 9V3H9M15 3H21V9M21 15V21H15M9 21H3V15"/></svg><span>Tela cheia</span>
        </button>
      </div>
    </div>
    <div class="xp-atlas">${regions.join('')}</div>
    <nav class="xp-next" aria-label="Além da trilha">
      ${start > 1 ? `<a href="${go(1)}">Mapa 1 a 100</a>` : ''}
      ${start > XP_TRACK_BASE_LEVELS + 1 ? `<a href="${go(start - XP_TRACK_DYNAMIC_LEVELS)}">‹ Anteriores</a>` : ''}
      ${end < XP_MAX_LEVEL ? `<a href="${go(end + 1)}">Continuar no nível ${end + 1} ›</a>` : ''}
    </nav>
    <div class="xp-standings" id="xp-ranking">
      <div class="xp-team"><strong>Ranking</strong><span>${formatNumber(sum.total_xp)} XP na equipe</span></div>
      <nav class="xp-game-roster" aria-label="Selecionar jogador">${roster}</nav>
    </div>
    <span class="xp-announcement" role="status"></span>
    <dialog class="xp-modal" aria-labelledby="xp-dialog-title">
      <form method="dialog"><button aria-label="Fechar">×</button></form>
      <h2 id="xp-dialog-title"></h2>
      <div data-xp-detail></div>
    </dialog>
  </section>`;
}

function renderEmployees(req: Request, employees: EmployeeView[], canManage: boolean): string {
  if (!employees.length) {
    return `<section class="xp-employee-grid xp-settings-only" aria-label="Funcionários XP"><article class="xp-empty"><h2>Nenhum jogador cadastrado ainda</h2><p>Cadastre os atendentes e gere XP diario para a trilha comecar a andar.</p></article></section>`;
  }
  return `<section class="xp-employee-grid xp-settings-only" aria-label="Funcionarios XP">${employees.map((employee) => renderEmployee(req, employee, canManage)).join('')}</section>`;
}

function renderEmployee(req: Request, employee: EmployeeView, canManage: boolean): string {
  const progress = employee.progress;
  const photo = photoUrl(employee.photo_path);
  const deleteAction = canManage && !employee.is_admin
    ? `<div class="xp-employee-actions" aria-label="Acoes do usuario"><form method="post" class="xp-delete-user-form">${csrfField(req)}<input type="hidden" name="action" value="deactivate_employee"><input type="hidden" name="employee_id" value="${e(employee.id)}"><button type="submit" class="xp-btn xp-btn-danger" aria-label="Inativar perfil ${e(employee.name)} do XP" data-xp-confirm="Inativar este perfil no XP? Ele sai da trilha e da lista, mas os lancamentos antigos ficam preservados.">Inativar perfil</button></form></div>`
    : '';
  const editAction = canManage
    ? `<details class="xp-edit-details"><summary>Editar usuário</summary><form method="post" enctype="multipart/form-data" class="xp-form xp-form-edit">${csrfField(req)}<input type="hidden" name="action" value="update_employee"><input type="hidden" name="employee_id" value="${e(employee.id)}"><label><span>Nome</span><input type="text" name="name" maxlength="180" value="${e(employee.name)}" required></label><label><span>Nova foto</span><input type="file" name="photo" accept="image/jpeg,image/png,image/webp" data-xp-photo-input><small>JPG, PNG ou WebP de até 3 MB.</small></label><div class="xp-photo-preview" hidden data-xp-photo-preview></div><button type="submit" class="xp-btn">Salvar</button></form></details>`
    : '';
  return `<article class="xp-employee-card ${employee.is_admin ? 'is-adm' : ''}" data-xp-employee-card="${e(employee.id)}" data-xp-employee-level="${e(progress.level)}">
    <div class="xp-employee-main">
      <div class="xp-avatar-frame ${employee.is_admin ? 'is-adm' : ''}">${photo ? `<img src="${e(photo)}?size=avatar" alt="${e(employee.name)}" loading="lazy" decoding="async">` : `<span>${employee.is_admin ? 'ADM' : e(employeeInitials(employee.name))}</span>`}</div>
      <div class="xp-employee-info">
        <span class="xp-rank">${employee.is_admin ? 'ADM' : `#${e(employee.rank)}`}</span>
        <h2>${e(employee.name)}</h2>
        <p>Nível ${e(progress.level)} ${progress.is_max ? "· Máximo" : `→ ${e(progress.next_level)}`}</p>
        ${employee.is_admin ? '<small class="xp-admin-player-note">Administrador</small>' : ''}
        <dl><div><dt>XP do mês</dt><dd>${e(formatNumber(employee.month_xp))}</dd></div><div><dt>XP total</dt><dd>${e(formatNumber(employee.total_xp))}</dd></div></dl>
      </div>
      <div class="xp-liquid-bar" style="--xp-fill-ratio:${progress.percent / 100}"><i aria-hidden="true"></i><span>${progress.is_max ? "Nível máximo" : `${formatNumber(progress.progress_xp)} / ${formatNumber(progress.required_xp)} XP`}</span></div>
    </div>
    <div class="xp-progress-line" style="--xp-fill-percent:${progress.percent}%" aria-label="Progresso para o próximo nível"><i></i><span>${e(formatPercent(progress.percent))}</span></div>
    ${deleteAction}
    ${editAction}
  </article>`;
}

function renderRecent(req: Request, sales: SaleRow[]): string {
  if (!sales.length) {
    return '<section class="xp-recent xp-settings-only" aria-label="Lancamentos recentes"><h2>Últimos lançamentos</h2><p>Nenhum lançamento ainda.</p></section>';
  }
  return `<section class="xp-recent xp-settings-only" aria-label="Lancamentos recentes"><h2>Últimos lançamentos</h2><div class="xp-recent-list">${sales
    .map((sale) => {
      const note = cleanText(sale.note || '', 255);
      const origin = sale.source === 'ponto_punch' ? 'Ponto' : sale.source === 'home_task' ? 'Tarefa da Home' : '';
      const automatic = origin === 'Ponto' ? 'Estorno pelo Ponto' : 'Crédito automático';
      return `<article>
        <div class="xp-recent-main"><strong>${e(sale.employee_name || 'Funcionario')}</strong><span>${e(brDate(sale.sale_date))}</span>${origin ? `<span>${origin}</span>` : ''}${note ? `<p class="xp-recent-note"><span>Observação</span>${e(note)}</p>` : ''}</div>
        <div class="xp-recent-xp" aria-label="XP do lancamento"><span>${e(formatNumber(sale.xp_points))} XP</span></div>
        ${origin ? `<span>${automatic}</span>` : `<form method="post">${csrfField(req)}<input type="hidden" name="action" value="delete_sale"><input type="hidden" name="sale_id" value="${e(sale.id)}"><button type="submit" class="xp-mini-danger" data-xp-confirm="Cancelar este lancamento?">Cancelar</button></form>`}
      </article>`;
    })
    .join('')}</div></section>`;
}

function asyncRoute(handler: (req: Request, res: Response, next: NextFunction) => Promise<void>) {
  return (req: Request, res: Response, next: NextFunction) => {
    handler(req, res, next).catch(next);
  };
}

function photoUpload(req: Request, res: Response, next: NextFunction): void {
  upload.single('photo')(req, res, (error) => {
    if (!error) return next();
    if (error instanceof multer.MulterError && error.code === 'LIMIT_FILE_SIZE') {
      setFlash(req, 'error', 'A foto precisa ter ate 3 MB.');
      res.redirect(`${BASE_PATH}/?tab=configuracoes`);
      return;
    }
    if (error instanceof multer.MulterError) {
      setFlash(req, 'error', 'Envio invalido. Use apenas uma foto JPG, PNG ou WEBP.');
      res.redirect(`${BASE_PATH}/?tab=configuracoes`);
      return;
    }
    if (error instanceof Error && error.message === 'Envie uma imagem JPG, PNG ou WEBP.') {
      setFlash(req, 'error', error.message);
      res.redirect(`${BASE_PATH}/?tab=configuracoes`);
      return;
    }
    next(error);
  });
}

const requireManagerBeforePhotoUpload = asyncRoute(async (req, res, next) => {
  const user = await requireUser(req, res);
  if (!user) return;
  try {
    ensureManager(user);
  } catch (error) {
    setFlash(req, 'error', error instanceof Error ? error.message : 'Acesso negado.');
    res.redirect(`${BASE_PATH}/?tab=configuracoes`);
    return;
  }
  res.locals.xpUser = user;
  next();
});

app.disable('x-powered-by');
app.set('trust proxy', true);
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(self), geolocation=()');
  next();
});
app.use((_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  next();
});
// The shared uploads volume is inside publicDir. Never serve it through static().
app.use(`${BASE_PATH}/assets`, express.static(path.join(publicDir, 'assets'), {
  index: false, dotfiles: 'ignore', setHeaders: setStaticAssetCacheHeaders,
}));
app.get([`${BASE_PATH}/styles.css`, `${BASE_PATH}/app.js`, `${BASE_PATH}/login-runner.js`], (req, res) => {
  if (typeof req.query.v === 'string') {
    res.removeHeader('Pragma');
    res.removeHeader('Expires');
    res.setHeader('Cache-Control', 'public, max-age=3600, must-revalidate');
  }
  res.sendFile(path.basename(req.path), { root: publicDir });
});
app.use(sessionMiddleware);
app.use(express.urlencoded({ extended: false, limit: '128kb' }));
app.get(`${BASE_PATH}/uploads/:folder/:file`, asyncRoute(async (req, res) => {
  const user = await resolveSessionUser(req);
  if (!user || !(await canAccessModule(user, 'xp'))) {
    res.status(user ? 403 : 401).end();
    return;
  }
  const photo = photoUrl(req.path);
  const size = req.query.size ?? 'full';
  if (!photo || (size !== 'avatar' && size !== 'full')) {
    res.status(404).end();
    return;
  }
  const active = await pgPool.query(
    "SELECT 1 FROM xp_employees WHERE photo_path = $1 AND status = 'ativo' AND deleted_at IS NULL LIMIT 1", [photo],
  );
  if (!active.rowCount) {
    res.status(404).end();
    return;
  }
  try {
    const preview = await readPhotoPreview(path.join(uploadRoot, photo.slice(`${BASE_PATH}/uploads/`.length)), size);
    res.vary('Cookie');
    res.setHeader('Cache-Control', 'private, no-cache, must-revalidate');
    res.type('image/webp').send(preview);
  } catch {
    res.status(404).end();
  }
}));

app.get([`${BASE_PATH}/health`, `${BASE_PATH}/health.php`], asyncRoute(async (_req, res) => {
  await Promise.all([pgPool.query('SELECT 1'), corePgPool.query('SELECT 1')]);
  res.json({ ok: true, service: SERVICE_NAME });
}));

app.get(`${BASE_PATH}/internal/migration-status`, asyncRoute(async (req, res) => {
  const user = await resolveSessionUser(req);
  if (!user || user.username !== 'adm') {
    res.status(user ? 403 : 401).json({ ok: false });
    return;
  }
  res.json({
    ok: true,
    service: SERVICE_NAME,
    version: SERVICE_VERSION,
    auth: await coreAuthHealth(),
    migration: null,
    postgres: await postgresStats(),
  });
}));

app.get(`${BASE_PATH}/api/me/xp-card`, asyncRoute(async (req, res) => {
  const user = await resolveSessionUser(req);
  if (!user) {
    res.status(401).json({ ok: false, authenticated: false, xp: null });
    return;
  }
  if (!(await canAccessModule(user, 'xp'))) {
    res.status(403).json({ ok: false, authenticated: true, xp: null });
    return;
  }

  const xp = await linkedXpProfile(user.id);
  res.json({
    ok: true,
    authenticated: true,
    source: SERVICE_NAME,
    user: { id: user.id, username: user.username },
    xp,
  });
}));

app.get(`${BASE_PATH}/login.php`, asyncRoute(async (req, res) => {
  let user = await currentUser(req.session.user);
  const homeUser = await userByHomeSso(req);
  if (homeUser && (!user || user.id !== homeUser.id)) {
    await regenerateWithUser(req, homeUser);
    user = homeUser;
  } else if (!user && homeUser) {
    await regenerateWithUser(req, homeUser);
    user = homeUser;
  }
  if (user) {
    res.redirect(`${BASE_PATH}/`);
    return;
  }
  res.redirect('/');
}));

app.post(`${BASE_PATH}/login.php`, asyncRoute(async (req, res) => {
  if (!csrfMatches(req)) {
    res.status(403).type('html').send(renderLogin(req, 'Sessao expirada. Tente novamente.'));
    return;
  }
  const password = String(req.body.password || '');
  const username = cleanText(req.body.username, 120);
  const waitSeconds = await loginWaitSeconds(req, username);
  if (waitSeconds > 0) {
    res.status(429).type('html').send(renderLogin(req, `Muitas tentativas de login. Aguarde cerca de ${Math.max(1, Math.ceil(waitSeconds / 60))} minuto(s).`));
    return;
  }
  const user = await authenticate(username, password);
  if (!user) {
    await registerLoginFailure(req, username);
    void logCoreAudit(null, 'login_xp_falha', 'user', null, `Tentativa de login XP falhou para usuario: ${username}`);
    res.status(401).type('html').send(renderLogin(req, 'Usuario ou senha incorretos.'));
    return;
  }
  const returnTo = loginRedirectTarget(req);
  await clearLoginRateLimit(req, username);
  req.session.regenerate((error) => {
    if (error) {
      res.status(500).type('html').send(renderLogin(req, 'Nao consegui renovar a sessao.'));
      return;
    }
    req.session.user = user;
    req.session.authenticationSource = 'direct';
    req.session.csrfToken = crypto.randomBytes(24).toString('hex');
    void logCoreAudit(user.id, 'login_xp', 'user', String(user.id), 'Login XP realizado.');
    res.redirect(returnTo);
  });
}));

app.get(`${BASE_PATH}/logout.php`, (req, res) => {
  req.session.destroy(() => {
    res.redirect('/');
  });
});

async function renderXpPage(req: Request, res: Response): Promise<void> {
  const user = await requireUser(req, res);
  if (!user) return;
  const context = monthContext(req.query.month);
  const activeTab = req.query.tab === 'configuracoes' ? 'configuracoes' : 'trilha';
  const refresh = activeTab === 'trilha' ? req.get('X-XP-Refresh') : undefined;
  const flash: Flash = refresh ? { type: '', message: '' } : takeFlash(req);
  const adminSettings = activeTab === 'configuracoes' && managerCanManage(user);
  const [employees, profile, sales, viewer] = await Promise.all([
    listEmployees(context),
    adminSettings ? adminProfile() : { photo_path: '' },
    adminSettings ? recentSales(9) : [],
    activeTab === 'trilha' ? linkedXpEmployeeId(user.id) : null,
  ]);
  let trail = '';
  if (activeTab === 'trilha') {
    const requested = Number(req.query.player);
    const selected = employees.find(p => p.id === requested) || employees.find(p => p.id === viewer) || employees[0];
    const version = crypto.createHash('sha256').update(JSON.stringify([viewer, context.month, employees.map(p =>
      [p.id, p.rank, p.name, p.photo_path, p.month_xp, p.total_xp])])).digest('hex');
    if (refresh === version) {
      res.status(204).end();
      return;
    }
    const [start, end] = levelTrackBounds(selected ? [selected] : [], Number(req.query.start));
    trail = renderTrail(employees, context.month, viewer, selected?.id || 0, start, end, version);
    if (refresh) {
      res.type('html').send(trail);
      return;
    }
  }
  res.type('html').send(renderMain(req, user, { employees, adminProfile: profile, recentSales: sales, context, activeTab, flash, trail }));
}

app.get([`${BASE_PATH}/`, `${BASE_PATH}/index.php`, BASE_PATH], asyncRoute(async (req, res) => {
  await renderXpPage(req, res);
}));

app.post([`${BASE_PATH}/`, `${BASE_PATH}/index.php`, BASE_PATH], requireManagerBeforePhotoUpload, photoUpload, asyncRoute(async (req, res) => {
  const user = res.locals.xpUser as User;
  const settingsUrl = `${BASE_PATH}/?tab=configuracoes&month=${encodeURIComponent(monthContext(req.query.month).month)}`;
  if (!csrfMatches(req)) {
    setFlash(req, 'error', 'Sessao expirada. Tente novamente.');
    res.redirect(settingsUrl);
    return;
  }
  try {
    ensureManager(user);
    const action = String(req.body.action || '');
    const file = req.file;
    if (action === 'create_employee') {
      await createEmployee(req.body.name, file, user.id);
      setFlash(req, 'success', 'Funcionario cadastrado no XP.');
    } else if (action === 'update_admin_profile') {
      await updateAdminProfile(req.body.name, file, user.id);
      setFlash(req, 'success', 'Perfil ADM atualizado.');
    } else if (action === 'update_employee') {
      await updateEmployee(Number(req.body.employee_id || 0), req.body.name, file, user.id);
      setFlash(req, 'success', 'Funcionario atualizado.');
    } else if (action === 'deactivate_employee') {
      await deactivateEmployee(Number(req.body.employee_id || 0), user.id);
      setFlash(req, 'success', 'Usuario removido do XP.');
    } else if (action === 'create_sale') {
      await createSale(Number(req.body.employee_id || 0), req.body.sale_date, req.body.amount, req.body.note, user.id, req.body.sale_token);
      setFlash(req, 'success', 'XP calculado e lancado.');
    } else if (action === 'delete_sale') {
      await deleteSale(Number(req.body.sale_id || 0), user.id);
      setFlash(req, 'success', 'Lancamento cancelado sem apagar historico.');
    } else {
      setFlash(req, 'error', 'Acao invalida.');
    }
  } catch (error) {
    setFlash(req, 'error', error instanceof Error ? error.message : 'Nao consegui salvar o XP agora.');
  }
  res.redirect(settingsUrl);
}));

app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
  console.error('[xp] request failed', error);
  res.status(500).type('html').send('<!doctype html><meta charset="utf-8"><title>XP</title><p>XP indisponivel.</p>');
});

async function withRetry(name: string, fn: () => Promise<unknown>, attempts = 20): Promise<void> {
  let lastError: unknown;
  for (let index = 1; index <= attempts; index += 1) {
    try {
      await fn();
      return;
    } catch (error) {
      lastError = error;
      console.warn(`[xp] waiting for ${name} (${index}/${attempts})`);
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }
  throw lastError;
}

async function start(): Promise<void> {
  await withRetry('postgres', () => pgPool.query('SELECT 1'));
  await withRetry('core postgres', () => requireCorePgPool('startup').query('SELECT COUNT(*) FROM core_users'));
  await ensureSchema();
  // Provision the reserved profile once, without rewriting it on every page view.
  const admin = await pgPool.query("SELECT 1 FROM xp_employees WHERE system_key = $1 AND status = 'ativo' AND deleted_at IS NULL", [XP_ADMIN_SYSTEM_KEY]);
  if (!admin.rowCount) await syncAdminEmployee((await adminProfile()).photo_path, null);
  app.listen(PORT, () => {
    console.log(`[xp] listening on ${PORT} at ${BASE_PATH}`);
  });
}

start().catch((error) => {
  console.error('[xp] failed to start', error);
  process.exit(1);
});
