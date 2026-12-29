import mysql from 'mysql2/promise';
import { config, isLoopbackHost } from './config.ts';
import type {
  DbUser,
  InterfaceMode,
  ListShare,
  Movie,
  MovieList,
  MovieReview,
  Platform,
  PublicUser,
  Recommendation,
  ShareScope,
  SharedViewer,
  UserGroup,
  UserRole,
} from './types.ts';

export type StorageDriver = 'mysql' | 'memory';

let pool: mysql.Pool | null = null;
let activeDriver: StorageDriver = 'memory';
let initPromise: Promise<void> | null = null;
let lastDbError: string | null = null;

function shouldAllowPublicKeyRetrieval(): boolean {
  const envVal = (config.mysql.allowPublicKeyRetrievalEnv || '').trim().toLowerCase();
  if (envVal === 'true' || envVal === '1') return true;
  if (envVal === 'false' || envVal === '0') {
    // Still automatically enable for loopback hosts to support MySQL 8 caching_sha2_password
    return isLoopbackHost(config.mysql.host);
  }
  return isLoopbackHost(config.mysql.host);
}

export function getMySqlConnectionOptions(): mysql.PoolOptions {
  const host = config.mysql.host || '127.0.0.1';
  const allowPublicKeyRetrieval = shouldAllowPublicKeyRetrieval();
  const options: mysql.PoolOptions = {
    host,
    port: config.mysql.port,
    user: config.mysql.user,
    password: config.mysql.password,
    database: config.mysql.database,
    waitForConnections: true,
    connectionLimit: 10,
    queueLimit: 0,
    charset: 'utf8mb4',
    allowPublicKeyRetrieval,
  };

  if (config.mysql.ssl) {
    options.ssl = {
      rejectUnauthorized: true,
    };
  }

  return options;
}

const DEFAULT_PLATFORMS: Array<{ name: string; type: 'streaming' | 'physical' | 'digital'; baseUrl: string }> = [
  { name: 'Netflix', type: 'streaming', baseUrl: 'https://www.netflix.com' },
  { name: 'Amazon Prime Video', type: 'streaming', baseUrl: 'https://www.primevideo.com' },
  { name: 'Apple TV+', type: 'streaming', baseUrl: 'https://tv.apple.com' },
  { name: 'Max', type: 'streaming', baseUrl: 'https://www.max.com' },
  { name: 'Disney+', type: 'streaming', baseUrl: 'https://www.disneyplus.com' },
  { name: 'Hulu', type: 'streaming', baseUrl: 'https://www.hulu.com' },
  { name: 'The Criterion Channel', type: 'streaming', baseUrl: 'https://www.criterionchannel.com' },
  { name: 'MUBI', type: 'streaming', baseUrl: 'https://mubi.com' },
  { name: 'Tubi', type: 'streaming', baseUrl: 'https://tubitv.com' },
  { name: 'Peacock', type: 'streaming', baseUrl: 'https://www.peacocktv.com' },
  { name: 'Paramount+', type: 'streaming', baseUrl: 'https://www.paramountplus.com' },
  { name: 'Blu-ray Shelf', type: 'physical', baseUrl: '' },
  { name: '4K UHD Disc', type: 'physical', baseUrl: '' },
  { name: 'DVD Collection', type: 'physical', baseUrl: '' },
  { name: 'Digital Purchase', type: 'digital', baseUrl: '' },
];

// In-memory preview store used ONLY when MYSQL_HOST is not configured or unreachable in dev preview
interface MemoryStore {
  seq: Record<string, number>;
  users: DbUser[];
  resets: Array<{ id: number; userId: number; tokenHash: string; expiresAt: number; used: boolean }>;
  verifications: Array<{ id: number; userId: number; tokenHash: string; expiresAt: number; used: boolean }>;
  platforms: Platform[];
  groups: Array<{ id: number; name: string; ownerId: number; createdAt: string }>;
  groupMembers: Array<{ groupId: number; userId: number }>;
  lists: Array<{
    id: number;
    name: string;
    description: string;
    ownerId: number;
    shareScope: ShareScope;
    createdAt: string;
  }>;
  listShares: Array<{ id: number; listId: number; targetType: 'user' | 'group'; targetId: number }>;
  movies: Array<{
    id: number;
    listId: number;
    addedBy: number;
    title: string;
    year: number | null;
    director: string;
    genre: string;
    runtimeMinutes: number | null;
    synopsis: string;
    posterUrl: string;
    imdbId: string;
    imdbUrl: string;
    platformId: number | null;
    platformUrl: string;
    physicalLocation: string;
    barcode: string;
    watched: boolean;
    watchedAt: string | null;
    createdAt: string;
  }>;
  movieListMemberships: Array<{ movieId: number; listId: number }>;
  movieWatchedStates: Array<{ movieId: number; userId: number; watched: boolean; watchedAt: string | null }>;
  reviews: MovieReview[];
  recommendations: Array<{
    id: number;
    fromUserId: number;
    toUserId: number;
    movieId: number | null;
    title: string;
    year: number | null;
    posterUrl: string;
    imdbId: string;
    imdbUrl: string;
    platformId: number | null;
    platformUrl: string;
    message: string;
    status: 'pending' | 'added' | 'dismissed';
    createdAt: string;
  }>;
  settings: Record<string, string>;
}

const mem: MemoryStore = {
  seq: {},
  users: [],
  resets: [],
  verifications: [],
  platforms: [],
  groups: [],
  groupMembers: [],
  lists: [],
  listShares: [],
  movies: [],
  movieListMemberships: [],
  movieWatchedStates: [],
  reviews: [],
  recommendations: [],
  settings: {},
};

function nextId(table: string): number {
  mem.seq[table] = (mem.seq[table] || 0) + 1;
  return mem.seq[table];
}

function nowIso(): string {
  return new Date().toISOString();
}

function normalizeListIdArray(listIds: number[] | undefined, fallback?: number): number[] {
  const unique = new Set<number>();
  if (Array.isArray(listIds)) {
    for (const raw of listIds) {
      const n = Number(raw);
      if (Number.isInteger(n) && n > 0) {
        unique.add(n);
        if (unique.size >= 50) break;
      }
    }
  }
  if (unique.size === 0 && fallback && Number.isInteger(fallback) && fallback > 0) {
    unique.add(fallback);
  }
  return Array.from(unique);
}

function normalizeInterfaceMode(raw: unknown): InterfaceMode {
  return raw === 'advanced' ? 'advanced' : 'basic';
}

function parseCollapsedListIds(raw: unknown): number[] {
  let arr: unknown[] = [];
  if (Array.isArray(raw)) {
    arr = raw;
  } else if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) arr = parsed;
    } catch {
      return [];
    }
  }
  const unique = new Set<number>();
  for (const v of arr) {
    const num = Number(v);
    if (Number.isInteger(num) && num > 0) {
      unique.add(num);
      if (unique.size >= 500) break;
    }
  }
  return Array.from(unique);
}

function toPublicUser(u: DbUser): PublicUser {
  return {
    id: u.id,
    email: u.email,
    name: u.name,
    role: u.role,
    interfaceMode: normalizeInterfaceMode(u.interfaceMode),
    collapsedListIds: parseCollapsedListIds(u.collapsedListIds),
    emailVerified: u.emailVerified,
    emailVerifiedAt: u.emailVerifiedAt,
    createdAt: u.createdAt,
  };
}

function seedMemoryDefaults() {
  if (mem.platforms.length === 0) {
    for (const p of DEFAULT_PLATFORMS) {
      mem.platforms.push({
        id: nextId('platforms'),
        name: p.name,
        type: p.type,
        baseUrl: p.baseUrl,
        createdAt: nowIso(),
      });
    }
  }
}

async function seedSampleCatalogForFirstAdmin(adminId: number) {
  const lists = await getVisibleLists(adminId);
  if (lists.length > 0) return;

  const platforms = await getAllPlatforms();
  const findPlatform = (name: string) => platforms.find((p) => p.name === name)?.id ?? null;

  const watchlist = await createList(
    adminId,
    'Weekend Watchlist',
    'Late-night noir, sci-fi classics, and festival picks waiting on deck.',
    'private'
  );
  const favorites = await createList(
    adminId,
    'House Classics Shelf',
    'Essential physical discs and shared favorites kept ready for movie night.',
    'all'
  );

  const starterMovies = [
    {
      listId: watchlist.id,
      title: 'Midnight Express',
      year: 1978,
      director: 'Alan Parker',
      genre: 'Thriller',
      runtimeMinutes: 121,
      synopsis: 'A tense late-night neo-noir journey unfolding across rain-slicked railway platforms and shadowed stations.',
      posterUrl: '/src/assets/images/poster_midnight_express_1797751575375.jpg',
      imdbId: 'tt0077928',
      imdbUrl: 'https://www.imdb.com/title/tt0077928/',
      platformId: findPlatform('The Criterion Channel'),
      platformUrl: 'https://www.criterionchannel.com',
      physicalLocation: '',
      barcode: '043396045217',
      watched: false,
    },
    {
      listId: watchlist.id,
      title: 'Orbital Horizon',
      year: 1984,
      director: 'Elena Vance',
      genre: 'Sci-Fi',
      runtimeMinutes: 138,
      synopsis: 'An exploratory crew charts a silent ringed gas giant on the outer frontier of the solar system.',
      posterUrl: '/src/assets/images/poster_orbital_horizon_1797751575327.jpg',
      imdbId: '',
      imdbUrl: '',
      platformId: findPlatform('4K UHD Disc'),
      platformUrl: '',
      physicalLocation: 'Living Room · Shelf A2',
      barcode: '883929712345',
      watched: false,
    },
    {
      listId: favorites.id,
      title: 'Coastal Summer',
      year: 1996,
      director: 'Marco Bellini',
      genre: 'Drama',
      runtimeMinutes: 108,
      synopsis: 'Two old friends reunite for one golden Mediterranean summer along a cliffside village road.',
      posterUrl: '/src/assets/images/poster_coastal_summer_1797751575491.jpg',
      imdbId: '',
      imdbUrl: '',
      platformId: findPlatform('MUBI'),
      platformUrl: 'https://mubi.com',
      physicalLocation: '',
      barcode: '',
      watched: true,
    },
    {
      listId: favorites.id,
      title: 'The Clockwork Vault',
      year: 1968,
      director: 'Claire Moreau',
      genre: 'Caper',
      runtimeMinutes: 114,
      synopsis: 'Three watchmakers orchestrate a silent art-deco bank heist during a citywide symphony gala.',
      posterUrl: '/src/assets/images/poster_clockwork_heist_1797751576240.jpg',
      imdbId: '',
      imdbUrl: '',
      platformId: findPlatform('Blu-ray Shelf'),
      platformUrl: '',
      physicalLocation: 'Den Cabinet · Row 1',
      barcode: '024543188902',
      watched: true,
    },
    {
      listId: watchlist.id,
      title: 'Cedar Valley',
      year: 2019,
      director: 'Hannah Brooks',
      genre: 'Mystery',
      runtimeMinutes: 126,
      synopsis: 'A foggy Pacific Northwest highway leads a returning journalist to a quiet timber lodge holding decades-old secrets.',
      posterUrl: '/src/assets/images/poster_cedar_valley_1797751577546.jpg',
      imdbId: '',
      imdbUrl: '',
      platformId: findPlatform('Amazon Prime Video'),
      platformUrl: 'https://www.primevideo.com',
      physicalLocation: '',
      barcode: '',
      watched: false,
    },
  ];

  for (const m of starterMovies) {
    await createMovie(adminId, m);
  }
}

async function initMySqlSchema(p: mysql.Pool): Promise<void> {
  const statements = [
    `CREATE TABLE IF NOT EXISTS users (
      id INT AUTO_INCREMENT PRIMARY KEY,
      email VARCHAR(255) NOT NULL UNIQUE,
      name VARCHAR(120) NOT NULL,
      password_hash VARCHAR(255) NOT NULL,
      role ENUM('user','admin') NOT NULL DEFAULT 'user',
      interface_mode ENUM('basic','advanced') NOT NULL DEFAULT 'basic',
      collapsed_list_ids TEXT NULL,
      email_verified TINYINT(1) NOT NULL DEFAULT 0,
      email_verified_at DATETIME NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
    `CREATE TABLE IF NOT EXISTS password_resets (
      id INT AUTO_INCREMENT PRIMARY KEY,
      user_id INT NOT NULL,
      token_hash CHAR(64) NOT NULL,
      expires_at DATETIME NOT NULL,
      used TINYINT(1) NOT NULL DEFAULT 0,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_token_hash (token_hash),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
    `CREATE TABLE IF NOT EXISTS email_verifications (
      id INT AUTO_INCREMENT PRIMARY KEY,
      user_id INT NOT NULL,
      token_hash CHAR(64) NOT NULL,
      expires_at DATETIME NOT NULL,
      used TINYINT(1) NOT NULL DEFAULT 0,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_verify_token_hash (token_hash),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
    `CREATE TABLE IF NOT EXISTS platforms (
      id INT AUTO_INCREMENT PRIMARY KEY,
      name VARCHAR(120) NOT NULL UNIQUE,
      type ENUM('streaming','physical','digital') NOT NULL DEFAULT 'streaming',
      base_url VARCHAR(500) NOT NULL DEFAULT '',
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
    `CREATE TABLE IF NOT EXISTS user_groups (
      id INT AUTO_INCREMENT PRIMARY KEY,
      name VARCHAR(120) NOT NULL,
      owner_id INT NOT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
    `CREATE TABLE IF NOT EXISTS group_members (
      group_id INT NOT NULL,
      user_id INT NOT NULL,
      PRIMARY KEY (group_id, user_id),
      FOREIGN KEY (group_id) REFERENCES user_groups(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
    `CREATE TABLE IF NOT EXISTS movie_lists (
      id INT AUTO_INCREMENT PRIMARY KEY,
      name VARCHAR(160) NOT NULL,
      description VARCHAR(500) NOT NULL DEFAULT '',
      owner_id INT NOT NULL,
      share_scope ENUM('private','all','custom') NOT NULL DEFAULT 'private',
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
    `CREATE TABLE IF NOT EXISTS list_shares (
      id INT AUTO_INCREMENT PRIMARY KEY,
      list_id INT NOT NULL,
      target_type ENUM('user','group') NOT NULL,
      target_id INT NOT NULL,
      UNIQUE KEY uniq_share (list_id, target_type, target_id),
      FOREIGN KEY (list_id) REFERENCES movie_lists(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
    `CREATE TABLE IF NOT EXISTS movies (
      id INT AUTO_INCREMENT PRIMARY KEY,
      list_id INT NOT NULL,
      added_by INT NOT NULL,
      title VARCHAR(255) NOT NULL,
      year INT NULL,
      director VARCHAR(255) NOT NULL DEFAULT '',
      genre VARCHAR(120) NOT NULL DEFAULT '',
      runtime_minutes INT NULL,
      synopsis TEXT NOT NULL,
      poster_url VARCHAR(1000) NOT NULL DEFAULT '',
      imdb_id VARCHAR(32) NOT NULL DEFAULT '',
      imdb_url VARCHAR(500) NOT NULL DEFAULT '',
      platform_id INT NULL,
      platform_url VARCHAR(1000) NOT NULL DEFAULT '',
      physical_location VARCHAR(255) NOT NULL DEFAULT '',
      barcode VARCHAR(64) NOT NULL DEFAULT '',
      watched TINYINT(1) NOT NULL DEFAULT 0,
      watched_at DATETIME NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_movies_list (list_id),
      INDEX idx_movies_barcode (barcode),
      FOREIGN KEY (list_id) REFERENCES movie_lists(id) ON DELETE CASCADE,
      FOREIGN KEY (added_by) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (platform_id) REFERENCES platforms(id) ON DELETE SET NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
    `CREATE TABLE IF NOT EXISTS movie_list_memberships (
      movie_id INT NOT NULL,
      list_id INT NOT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (movie_id, list_id),
      INDEX idx_mlm_list (list_id),
      FOREIGN KEY (movie_id) REFERENCES movies(id) ON DELETE CASCADE,
      FOREIGN KEY (list_id) REFERENCES movie_lists(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
    `CREATE TABLE IF NOT EXISTS movie_watched_states (
      movie_id INT NOT NULL,
      user_id INT NOT NULL,
      watched TINYINT(1) NOT NULL DEFAULT 1,
      watched_at DATETIME NULL,
      PRIMARY KEY (movie_id, user_id),
      FOREIGN KEY (movie_id) REFERENCES movies(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
    `CREATE TABLE IF NOT EXISTS movie_reviews (
      id INT AUTO_INCREMENT PRIMARY KEY,
      movie_id INT NOT NULL,
      user_id INT NOT NULL,
      rating TINYINT NOT NULL,
      comment TEXT NOT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uniq_movie_user_review (movie_id, user_id),
      FOREIGN KEY (movie_id) REFERENCES movies(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
    `CREATE TABLE IF NOT EXISTS recommendations (
      id INT AUTO_INCREMENT PRIMARY KEY,
      from_user_id INT NOT NULL,
      to_user_id INT NOT NULL,
      movie_id INT NULL,
      title VARCHAR(255) NOT NULL,
      year INT NULL,
      poster_url VARCHAR(1000) NOT NULL DEFAULT '',
      imdb_id VARCHAR(32) NOT NULL DEFAULT '',
      imdb_url VARCHAR(500) NOT NULL DEFAULT '',
      platform_id INT NULL,
      platform_url VARCHAR(1000) NOT NULL DEFAULT '',
      message VARCHAR(500) NOT NULL DEFAULT '',
      status ENUM('pending','added','dismissed') NOT NULL DEFAULT 'pending',
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (from_user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (to_user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (platform_id) REFERENCES platforms(id) ON DELETE SET NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  ];

  for (const sql of statements) {
    await p.query(sql);
  }

  // Idempotently backfill movie_list_memberships for any existing movies
  await p.query(
    'INSERT IGNORE INTO movie_list_memberships (movie_id, list_id) SELECT id, list_id FROM movies'
  );

  // Safely migrate existing users tables created before email verification existed
  const [colRows] = await p.execute<mysql.RowDataPacket[]>(
    `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME = 'email_verified'`
  );
  if (colRows.length === 0) {
    await p.query('ALTER TABLE users ADD COLUMN email_verified TINYINT(1) NOT NULL DEFAULT 0');
    await p.query('ALTER TABLE users ADD COLUMN email_verified_at DATETIME NULL');
    await p.query('UPDATE users SET email_verified = 1, email_verified_at = NOW()');
  }

  // Safely migrate existing users tables created before interface_mode existed
  const [modeColRows] = await p.execute<mysql.RowDataPacket[]>(
    `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME = 'interface_mode'`
  );
  if (modeColRows.length === 0) {
    await p.query("ALTER TABLE users ADD COLUMN interface_mode ENUM('basic','advanced') NOT NULL DEFAULT 'basic'");
  }

  // Safely migrate existing users tables created before collapsed_list_ids existed
  const [collapsedColRows] = await p.execute<mysql.RowDataPacket[]>(
    `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME = 'collapsed_list_ids'`
  );
  if (collapsedColRows.length === 0) {
    await p.query('ALTER TABLE users ADD COLUMN collapsed_list_ids TEXT NULL');
  }

  // Safely migrate existing recommendations tables created before movie_id existed
  const [recMovieColRows] = await p.execute<mysql.RowDataPacket[]>(
    `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'recommendations' AND COLUMN_NAME = 'movie_id'`
  );
  if (recMovieColRows.length === 0) {
    await p.query('ALTER TABLE recommendations ADD COLUMN movie_id INT NULL AFTER to_user_id');
  }

  // Track one-time data migrations so historical backfills do not overwrite future records
  await p.query(
    `CREATE TABLE IF NOT EXISTS app_migrations (
      id VARCHAR(100) PRIMARY KEY,
      applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`
  );

  // Store admin-editable application settings (e.g., email templates)
  await p.query(
    `CREATE TABLE IF NOT EXISTS app_settings (
      setting_key VARCHAR(100) PRIMARY KEY,
      setting_value TEXT NOT NULL,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`
  );
  const migrationId = 'movies_added_by_from_list_owner_v1';
  const [migRows] = await p.execute<mysql.RowDataPacket[]>(
    'SELECT id FROM app_migrations WHERE id = ? LIMIT 1',
    [migrationId]
  );
  if (migRows.length === 0) {
    await p.query(
      `UPDATE movies m
       JOIN movie_lists l ON l.id = m.list_id
       SET m.added_by = l.owner_id
       WHERE m.added_by <> l.owner_id`
    );
    await p.execute('INSERT IGNORE INTO app_migrations (id) VALUES (?)', [migrationId]);
  }

  const watchedMigrationId = 'movie_watched_states_backfill_v1';
  const [watchedMigRows] = await p.execute<mysql.RowDataPacket[]>(
    'SELECT id FROM app_migrations WHERE id = ? LIMIT 1',
    [watchedMigrationId]
  );
  if (watchedMigRows.length === 0) {
    await p.query(
      `INSERT IGNORE INTO movie_watched_states (movie_id, user_id, watched, watched_at)
       SELECT m.id, m.added_by, 1, COALESCE(m.watched_at, NOW())
       FROM movies m
       WHERE m.watched = 1`
    );
    await p.execute('INSERT IGNORE INTO app_migrations (id) VALUES (?)', [watchedMigrationId]);
  }

  const [existing] = await p.query<mysql.RowDataPacket[]>('SELECT COUNT(*) AS cnt FROM platforms');
  const count = Number(existing[0]?.cnt || 0);
  if (count === 0) {
    for (const plat of DEFAULT_PLATFORMS) {
      await p.execute(
        'INSERT IGNORE INTO platforms (name, type, base_url) VALUES (?, ?, ?)',
        [plat.name, plat.type, plat.baseUrl]
      );
    }
  }
}

export async function ensureDbReady(): Promise<void> {
  if (initPromise) return initPromise;
  initPromise = (async () => {
    if (config.mysql.host) {
      try {
        const candidate = mysql.createPool(getMySqlConnectionOptions());
        await candidate.query('SELECT 1');
        await initMySqlSchema(candidate);
        pool = candidate;
        activeDriver = 'mysql';
        lastDbError = null;
        console.log(
          `[Director] Connected to MySQL (${config.mysql.host}:${config.mysql.port}/${config.mysql.database}, allowPublicKeyRetrieval=${shouldAllowPublicKeyRetrieval()}, ssl=${config.mysql.ssl})`
        );
        return;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to connect to MySQL';
        lastDbError = msg;
        console.warn(`[Director] MySQL unavailable (${msg}); falling back to in-memory preview store.`);
      }
    }
    seedMemoryDefaults();
    activeDriver = 'memory';
  })();
  return initPromise;
}

export function getStorageStatus() {
  return {
    driver: activeDriver,
    mysqlConfigured: Boolean(config.mysql.host),
    lastDbError,
  };
}

// ---------- USERS ----------
export async function countUsers(): Promise<number> {
  await ensureDbReady();
  if (activeDriver === 'mysql' && pool) {
    const [rows] = await pool.query<mysql.RowDataPacket[]>('SELECT COUNT(*) AS cnt FROM users');
    return Number(rows[0]?.cnt || 0);
  }
  return mem.users.length;
}

export async function getUserByEmail(email: string): Promise<DbUser | null> {
  await ensureDbReady();
  const normalized = email.trim().toLowerCase();
  if (activeDriver === 'mysql' && pool) {
    const [rows] = await pool.execute<mysql.RowDataPacket[]>(
      'SELECT id, email, name, password_hash, role, interface_mode, collapsed_list_ids, email_verified, email_verified_at, created_at FROM users WHERE email = ? LIMIT 1',
      [normalized]
    );
    const r = rows[0];
    if (!r) return null;
    return {
      id: Number(r.id),
      email: String(r.email),
      name: String(r.name),
      passwordHash: String(r.password_hash),
      role: r.role as UserRole,
      interfaceMode: normalizeInterfaceMode(r.interface_mode),
      collapsedListIds: parseCollapsedListIds(r.collapsed_list_ids),
      emailVerified: Number(r.email_verified) === 1,
      emailVerifiedAt: r.email_verified_at ? new Date(r.email_verified_at).toISOString() : null,
      createdAt: new Date(r.created_at).toISOString(),
    };
  }
  return mem.users.find((u) => u.email === normalized) || null;
}

export async function getUserById(id: number): Promise<DbUser | null> {
  await ensureDbReady();
  if (activeDriver === 'mysql' && pool) {
    const [rows] = await pool.execute<mysql.RowDataPacket[]>(
      'SELECT id, email, name, password_hash, role, interface_mode, collapsed_list_ids, email_verified, email_verified_at, created_at FROM users WHERE id = ? LIMIT 1',
      [id]
    );
    const r = rows[0];
    if (!r) return null;
    return {
      id: Number(r.id),
      email: String(r.email),
      name: String(r.name),
      passwordHash: String(r.password_hash),
      role: r.role as UserRole,
      interfaceMode: normalizeInterfaceMode(r.interface_mode),
      collapsedListIds: parseCollapsedListIds(r.collapsed_list_ids),
      emailVerified: Number(r.email_verified) === 1,
      emailVerifiedAt: r.email_verified_at ? new Date(r.email_verified_at).toISOString() : null,
      createdAt: new Date(r.created_at).toISOString(),
    };
  }
  return mem.users.find((u) => u.id === id) || null;
}

export async function getAllUsers(): Promise<PublicUser[]> {
  await ensureDbReady();
  if (activeDriver === 'mysql' && pool) {
    const [rows] = await pool.query<mysql.RowDataPacket[]>(
      'SELECT id, email, name, role, interface_mode, collapsed_list_ids, email_verified, email_verified_at, created_at FROM users ORDER BY name ASC, id ASC'
    );
    return rows.map((r) => ({
      id: Number(r.id),
      email: String(r.email),
      name: String(r.name),
      role: r.role as UserRole,
      interfaceMode: normalizeInterfaceMode(r.interface_mode),
      collapsedListIds: parseCollapsedListIds(r.collapsed_list_ids),
      emailVerified: Number(r.email_verified) === 1,
      emailVerifiedAt: r.email_verified_at ? new Date(r.email_verified_at).toISOString() : null,
      createdAt: new Date(r.created_at).toISOString(),
    }));
  }
  return [...mem.users]
    .sort((a, b) => a.name.localeCompare(b.name))
    .map(toPublicUser);
}

export async function createUser(
  email: string,
  name: string,
  passwordHash: string,
  role: UserRole,
  seedCatalog = false,
  emailVerified = false
): Promise<PublicUser> {
  await ensureDbReady();
  const normalized = email.trim().toLowerCase();
  const cleanName = name.trim();
  const verifiedAt = emailVerified ? new Date() : null;
  let created: PublicUser;

  if (activeDriver === 'mysql' && pool) {
    const [result] = await pool.execute<mysql.ResultSetHeader>(
      'INSERT INTO users (email, name, password_hash, role, interface_mode, collapsed_list_ids, email_verified, email_verified_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [normalized, cleanName, passwordHash, role, 'basic', '[]', emailVerified ? 1 : 0, verifiedAt]
    );
    created = {
      id: result.insertId,
      email: normalized,
      name: cleanName,
      role,
      interfaceMode: 'basic',
      collapsedListIds: [],
      emailVerified,
      emailVerifiedAt: verifiedAt ? verifiedAt.toISOString() : null,
      createdAt: nowIso(),
    };
  } else {
    if (mem.users.some((u) => u.email === normalized)) {
      const err = new Error('Duplicate email') as Error & { code?: string };
      err.code = 'ER_DUP_ENTRY';
      throw err;
    }
    const user: DbUser = {
      id: nextId('users'),
      email: normalized,
      name: cleanName,
      passwordHash,
      role,
      interfaceMode: 'basic',
      collapsedListIds: [],
      emailVerified,
      emailVerifiedAt: verifiedAt ? verifiedAt.toISOString() : null,
      createdAt: nowIso(),
    };
    mem.users.push(user);
    created = toPublicUser(user);
  }

  if (seedCatalog) {
    await seedSampleCatalogForFirstAdmin(created.id);
  }
  return created;
}

export async function updateUserAdmin(
  id: number,
  updates: {
    name?: string;
    email?: string;
    role?: UserRole;
    emailVerified?: boolean;
    passwordHash?: string;
  }
): Promise<PublicUser | null> {
  await ensureDbReady();
  const existing = await getUserById(id);
  if (!existing) return null;

  const nextName = updates.name !== undefined ? updates.name.trim() : existing.name;
  const nextEmail = updates.email !== undefined ? updates.email.trim().toLowerCase() : existing.email;
  const nextRole = updates.role !== undefined ? updates.role : existing.role;
  const nextVerified = updates.emailVerified !== undefined ? updates.emailVerified : existing.emailVerified;
  const nextVerifiedAt = nextVerified ? (existing.emailVerifiedAt || nowIso()) : null;
  const nextPasswordHash = updates.passwordHash !== undefined ? updates.passwordHash : existing.passwordHash;

  if (activeDriver === 'mysql' && pool) {
    await pool.execute(
      `UPDATE users SET name = ?, email = ?, role = ?, email_verified = ?, email_verified_at = ?, password_hash = ?
       WHERE id = ?`,
      [
        nextName,
        nextEmail,
        nextRole,
        nextVerified ? 1 : 0,
        nextVerifiedAt ? new Date(nextVerifiedAt) : null,
        nextPasswordHash,
        id,
      ]
    );
  } else {
    if (nextEmail !== existing.email && mem.users.some((u) => u.email === nextEmail && u.id !== id)) {
      const err = new Error('Duplicate email') as Error & { code?: string };
      err.code = 'ER_DUP_ENTRY';
      throw err;
    }
    const target = mem.users.find((u) => u.id === id);
    if (!target) return null;
    target.name = nextName;
    target.email = nextEmail;
    target.role = nextRole;
    target.emailVerified = nextVerified;
    target.emailVerifiedAt = nextVerifiedAt;
    target.passwordHash = nextPasswordHash;
  }

  const updated = await getUserById(id);
  return updated ? toPublicUser(updated) : null;
}

export async function updateUserProfile(
  id: number,
  updates: {
    name?: string;
    email?: string;
    interfaceMode?: InterfaceMode;
    collapsedListIds?: number[];
  }
): Promise<PublicUser | null> {
  await ensureDbReady();
  const existing = await getUserById(id);
  if (!existing) return null;

  const nextName = updates.name !== undefined ? updates.name.trim() : existing.name;
  const nextEmail = updates.email !== undefined ? updates.email.trim().toLowerCase() : existing.email;
  const nextMode =
    updates.interfaceMode !== undefined
      ? normalizeInterfaceMode(updates.interfaceMode)
      : existing.interfaceMode;
  const nextCollapsed =
    updates.collapsedListIds !== undefined
      ? parseCollapsedListIds(updates.collapsedListIds)
      : existing.collapsedListIds;

  if (activeDriver === 'mysql' && pool) {
    await pool.execute(
      'UPDATE users SET name = ?, email = ?, interface_mode = ?, collapsed_list_ids = ? WHERE id = ?',
      [nextName, nextEmail, nextMode, JSON.stringify(nextCollapsed), id]
    );
  } else {
    if (nextEmail !== existing.email && mem.users.some((u) => u.email === nextEmail && u.id !== id)) {
      const err = new Error('Duplicate email') as Error & { code?: string };
      err.code = 'ER_DUP_ENTRY';
      throw err;
    }
    const target = mem.users.find((u) => u.id === id);
    if (!target) return null;
    target.name = nextName;
    target.email = nextEmail;
    target.interfaceMode = nextMode;
    target.collapsedListIds = nextCollapsed;
  }

  const updated = await getUserById(id);
  return updated ? toPublicUser(updated) : null;
}

export async function updateUserRole(id: number, role: UserRole): Promise<void> {
  await ensureDbReady();
  if (activeDriver === 'mysql' && pool) {
    await pool.execute('UPDATE users SET role = ? WHERE id = ?', [role, id]);
    return;
  }
  const u = mem.users.find((x) => x.id === id);
  if (u) u.role = role;
}

export async function setUserEmailVerified(id: number, verified: boolean): Promise<void> {
  await ensureDbReady();
  const verifiedAt = verified ? new Date() : null;
  if (activeDriver === 'mysql' && pool) {
    await pool.execute('UPDATE users SET email_verified = ?, email_verified_at = ? WHERE id = ?', [
      verified ? 1 : 0,
      verifiedAt,
      id,
    ]);
    return;
  }
  const u = mem.users.find((x) => x.id === id);
  if (u) {
    u.emailVerified = verified;
    u.emailVerifiedAt = verifiedAt ? verifiedAt.toISOString() : null;
  }
}

export async function updateUserPassword(id: number, passwordHash: string): Promise<void> {
  await ensureDbReady();
  if (activeDriver === 'mysql' && pool) {
    await pool.execute('UPDATE users SET password_hash = ? WHERE id = ?', [passwordHash, id]);
    return;
  }
  const u = mem.users.find((x) => x.id === id);
  if (u) u.passwordHash = passwordHash;
}

export async function deleteUser(id: number): Promise<void> {
  await ensureDbReady();
  if (activeDriver === 'mysql' && pool) {
    // Re-home movies whose primary list belongs to this user but that also live on another user's list
    const [rehomeRows] = await pool.execute<mysql.RowDataPacket[]>(
      `SELECT m.id AS movie_id, MIN(mlm.list_id) AS next_list_id
       FROM movies m
       JOIN movie_lists owned ON owned.id = m.list_id AND owned.owner_id = ?
       JOIN movie_list_memberships mlm ON mlm.movie_id = m.id
       JOIN movie_lists other_l ON other_l.id = mlm.list_id AND other_l.owner_id <> ?
       WHERE m.added_by <> ?
       GROUP BY m.id`,
      [id, id, id]
    );
    for (const row of rehomeRows) {
      await pool.execute('UPDATE movies SET list_id = ? WHERE id = ?', [
        Number(row.next_list_id),
        Number(row.movie_id),
      ]);
    }
    await pool.execute('DELETE FROM users WHERE id = ?', [id]);
    return;
  }
  mem.users = mem.users.filter((u) => u.id !== id);
  mem.verifications = mem.verifications.filter((v) => v.userId !== id);
  mem.resets = mem.resets.filter((r) => r.userId !== id);
  const ownedGroupIds = new Set(mem.groups.filter((g) => g.ownerId === id).map((g) => g.id));
  mem.groups = mem.groups.filter((g) => g.ownerId !== id);
  mem.groupMembers = mem.groupMembers.filter((m) => m.userId !== id && !ownedGroupIds.has(m.groupId));
  const ownedListIds = new Set(mem.lists.filter((l) => l.ownerId === id).map((l) => l.id));
  mem.lists = mem.lists.filter((l) => l.ownerId !== id);
  mem.listShares = mem.listShares.filter((s) => !ownedListIds.has(s.listId) && !(s.targetType === 'user' && s.targetId === id));
  mem.movieListMemberships = mem.movieListMemberships.filter((mlm) => !ownedListIds.has(mlm.listId));
  const removedMovieIds = new Set<number>();
  for (const m of mem.movies) {
    if (ownedListIds.has(m.listId)) {
      const alt = mem.movieListMemberships.find((mlm) => mlm.movieId === m.id && !ownedListIds.has(mlm.listId));
      if (alt && m.addedBy !== id) {
        m.listId = alt.listId;
      } else {
        removedMovieIds.add(m.id);
      }
    }
  }
  mem.movies = mem.movies.filter((m) => !removedMovieIds.has(m.id));
  mem.movieListMemberships = mem.movieListMemberships.filter((mlm) => !removedMovieIds.has(mlm.movieId));
  mem.reviews = mem.reviews.filter((r) => r.userId !== id && !removedMovieIds.has(r.movieId));
  mem.movieWatchedStates = mem.movieWatchedStates.filter(
    (w) => w.userId !== id && !removedMovieIds.has(w.movieId)
  );
  mem.recommendations = mem.recommendations.filter((r) => r.fromUserId !== id && r.toUserId !== id);
}

// ---------- EMAIL VERIFICATIONS ----------
export async function createEmailVerification(userId: number, tokenHash: string, expiresAtMs: number): Promise<void> {
  await ensureDbReady();
  if (activeDriver === 'mysql' && pool) {
    await pool.execute('UPDATE email_verifications SET used = 1 WHERE user_id = ? AND used = 0', [userId]);
    await pool.execute(
      'INSERT INTO email_verifications (user_id, token_hash, expires_at, used) VALUES (?, ?, ?, 0)',
      [userId, tokenHash, new Date(expiresAtMs)]
    );
    return;
  }
  mem.verifications.forEach((v) => {
    if (v.userId === userId && !v.used) v.used = true;
  });
  mem.verifications.push({ id: nextId('verifications'), userId, tokenHash, expiresAt: expiresAtMs, used: false });
}

export async function consumeEmailVerification(tokenHash: string): Promise<PublicUser | null> {
  await ensureDbReady();
  let userId: number | null = null;
  if (activeDriver === 'mysql' && pool) {
    const [rows] = await pool.execute<mysql.RowDataPacket[]>(
      'SELECT id, user_id, expires_at, used FROM email_verifications WHERE token_hash = ? LIMIT 1',
      [tokenHash]
    );
    const r = rows[0];
    if (!r || Number(r.used) === 1 || new Date(r.expires_at).getTime() < Date.now()) {
      return null;
    }
    await pool.execute('UPDATE email_verifications SET used = 1 WHERE id = ?', [Number(r.id)]);
    userId = Number(r.user_id);
  } else {
    const found = mem.verifications.find((x) => x.tokenHash === tokenHash && !x.used && x.expiresAt >= Date.now());
    if (!found) return null;
    found.used = true;
    userId = found.userId;
  }

  await setUserEmailVerified(userId, true);
  const user = await getUserById(userId);
  return user ? toPublicUser(user) : null;
}

// ---------- PASSWORD RESETS ----------
export async function createPasswordReset(userId: number, tokenHash: string, expiresAtMs: number): Promise<void> {
  await ensureDbReady();
  if (activeDriver === 'mysql' && pool) {
    await pool.execute(
      'INSERT INTO password_resets (user_id, token_hash, expires_at, used) VALUES (?, ?, ?, 0)',
      [userId, tokenHash, new Date(expiresAtMs)]
    );
    return;
  }
  mem.resets.push({ id: nextId('resets'), userId, tokenHash, expiresAt: expiresAtMs, used: false });
}

export async function consumePasswordReset(tokenHash: string): Promise<number | null> {
  await ensureDbReady();
  if (activeDriver === 'mysql' && pool) {
    const [rows] = await pool.execute<mysql.RowDataPacket[]>(
      'SELECT id, user_id, expires_at, used FROM password_resets WHERE token_hash = ? LIMIT 1',
      [tokenHash]
    );
    const r = rows[0];
    if (!r || Number(r.used) === 1 || new Date(r.expires_at).getTime() < Date.now()) {
      return null;
    }
    await pool.execute('UPDATE password_resets SET used = 1 WHERE id = ?', [Number(r.id)]);
    return Number(r.user_id);
  }
  const found = mem.resets.find((x) => x.tokenHash === tokenHash && !x.used && x.expiresAt >= Date.now());
  if (!found) return null;
  found.used = true;
  return found.userId;
}

// ---------- PLATFORMS ----------
export async function getAllPlatforms(): Promise<Platform[]> {
  await ensureDbReady();
  if (activeDriver === 'mysql' && pool) {
    const [rows] = await pool.query<mysql.RowDataPacket[]>(
      'SELECT id, name, type, base_url, created_at FROM platforms ORDER BY type ASC, name ASC'
    );
    return rows.map((r) => ({
      id: Number(r.id),
      name: String(r.name),
      type: r.type as 'streaming' | 'physical' | 'digital',
      baseUrl: String(r.base_url || ''),
      createdAt: new Date(r.created_at).toISOString(),
    }));
  }
  return [...mem.platforms].sort((a, b) => a.type.localeCompare(b.type) || a.name.localeCompare(b.name));
}

export async function createPlatform(
  name: string,
  type: 'streaming' | 'physical' | 'digital',
  baseUrl: string
): Promise<Platform> {
  await ensureDbReady();
  const cleanName = name.trim();
  const cleanUrl = baseUrl.trim();
  if (activeDriver === 'mysql' && pool) {
    const [result] = await pool.execute<mysql.ResultSetHeader>(
      'INSERT INTO platforms (name, type, base_url) VALUES (?, ?, ?)',
      [cleanName, type, cleanUrl]
    );
    return { id: result.insertId, name: cleanName, type, baseUrl: cleanUrl, createdAt: nowIso() };
  }
  if (mem.platforms.some((p) => p.name.toLowerCase() === cleanName.toLowerCase())) {
    const err = new Error('Platform already exists') as Error & { code?: string };
    err.code = 'ER_DUP_ENTRY';
    throw err;
  }
  const p: Platform = { id: nextId('platforms'), name: cleanName, type, baseUrl: cleanUrl, createdAt: nowIso() };
  mem.platforms.push(p);
  return p;
}

export async function updatePlatform(
  id: number,
  name: string,
  type: 'streaming' | 'physical' | 'digital',
  baseUrl: string
): Promise<void> {
  await ensureDbReady();
  if (activeDriver === 'mysql' && pool) {
    await pool.execute(
      'UPDATE platforms SET name = ?, type = ?, base_url = ? WHERE id = ?',
      [name.trim(), type, baseUrl.trim(), id]
    );
    return;
  }
  const p = mem.platforms.find((x) => x.id === id);
  if (p) {
    p.name = name.trim();
    p.type = type;
    p.baseUrl = baseUrl.trim();
  }
}

export async function deletePlatform(id: number): Promise<void> {
  await ensureDbReady();
  if (activeDriver === 'mysql' && pool) {
    await pool.execute('DELETE FROM platforms WHERE id = ?', [id]);
    return;
  }
  mem.platforms = mem.platforms.filter((p) => p.id !== id);
  mem.movies.forEach((m) => {
    if (m.platformId === id) m.platformId = null;
  });
}

// ---------- GROUPS ----------
export async function getUserGroups(userId: number): Promise<UserGroup[]> {
  await ensureDbReady();
  const users = await getAllUsers();
  const userMap = new Map(users.map((u) => [u.id, u]));

  if (activeDriver === 'mysql' && pool) {
    const [groupRows] = await pool.execute<mysql.RowDataPacket[]>(
      `SELECT DISTINCT g.id, g.name, g.owner_id, g.created_at
       FROM user_groups g
       LEFT JOIN group_members gm ON gm.group_id = g.id
       WHERE g.owner_id = ? OR gm.user_id = ?
       ORDER BY g.name ASC`,
      [userId, userId]
    );
    if (groupRows.length === 0) return [];
    const groupIds = groupRows.map((g) => Number(g.id));
    const placeholders = groupIds.map(() => '?').join(',');
    const [memberRows] = await pool.execute<mysql.RowDataPacket[]>(
      `SELECT group_id, user_id FROM group_members WHERE group_id IN (${placeholders})`,
      groupIds
    );
    const byGroup = new Map<number, number[]>();
    for (const mr of memberRows) {
      const gid = Number(mr.group_id);
      const list = byGroup.get(gid) || [];
      list.push(Number(mr.user_id));
      byGroup.set(gid, list);
    }
    return groupRows.map((g) => {
      const gid = Number(g.id);
      const mIds = byGroup.get(gid) || [];
      return {
        id: gid,
        name: String(g.name),
        ownerId: Number(g.owner_id),
        ownerName: userMap.get(Number(g.owner_id))?.name || 'Unknown',
        memberIds: mIds,
        members: mIds
          .map((id) => userMap.get(id))
          .filter((u): u is PublicUser => Boolean(u))
          .map((u) => ({ id: u.id, name: u.name, email: u.email })),
        createdAt: new Date(g.created_at).toISOString(),
      };
    });
  }

  return mem.groups
    .filter((g) => g.ownerId === userId || mem.groupMembers.some((m) => m.groupId === g.id && m.userId === userId))
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((g) => {
      const mIds = mem.groupMembers.filter((m) => m.groupId === g.id).map((m) => m.userId);
      return {
        id: g.id,
        name: g.name,
        ownerId: g.ownerId,
        ownerName: userMap.get(g.ownerId)?.name || 'Unknown',
        memberIds: mIds,
        members: mIds
          .map((id) => userMap.get(id))
          .filter((u): u is PublicUser => Boolean(u))
          .map((u) => ({ id: u.id, name: u.name, email: u.email })),
        createdAt: g.createdAt,
      };
    });
}

export async function createGroup(ownerId: number, name: string, memberIds: number[]): Promise<UserGroup> {
  await ensureDbReady();
  const uniqueMembers = [...new Set(memberIds.filter((id) => Number.isInteger(id) && id > 0))];

  let groupId: number;
  if (activeDriver === 'mysql' && pool) {
    const [result] = await pool.execute<mysql.ResultSetHeader>(
      'INSERT INTO user_groups (name, owner_id) VALUES (?, ?)',
      [name.trim(), ownerId]
    );
    groupId = result.insertId;
    for (const uid of uniqueMembers) {
      await pool.execute('INSERT IGNORE INTO group_members (group_id, user_id) VALUES (?, ?)', [groupId, uid]);
    }
  } else {
    groupId = nextId('groups');
    mem.groups.push({ id: groupId, name: name.trim(), ownerId, createdAt: nowIso() });
    for (const uid of uniqueMembers) {
      mem.groupMembers.push({ groupId, userId: uid });
    }
  }
  const all = await getUserGroups(ownerId);
  return all.find((g) => g.id === groupId)!;
}

export async function updateGroup(groupId: number, ownerId: number, name: string, memberIds: number[]): Promise<boolean> {
  await ensureDbReady();
  const uniqueMembers = [...new Set(memberIds.filter((id) => Number.isInteger(id) && id > 0))];
  if (activeDriver === 'mysql' && pool) {
    const [rows] = await pool.execute<mysql.RowDataPacket[]>(
      'SELECT owner_id FROM user_groups WHERE id = ? LIMIT 1',
      [groupId]
    );
    if (!rows[0] || Number(rows[0].owner_id) !== ownerId) return false;
    await pool.execute('UPDATE user_groups SET name = ? WHERE id = ?', [name.trim(), groupId]);
    await pool.execute('DELETE FROM group_members WHERE group_id = ?', [groupId]);
    for (const uid of uniqueMembers) {
      await pool.execute('INSERT IGNORE INTO group_members (group_id, user_id) VALUES (?, ?)', [groupId, uid]);
    }
    return true;
  }
  const g = mem.groups.find((x) => x.id === groupId && x.ownerId === ownerId);
  if (!g) return false;
  g.name = name.trim();
  mem.groupMembers = mem.groupMembers.filter((m) => m.groupId !== groupId);
  for (const uid of uniqueMembers) {
    mem.groupMembers.push({ groupId, userId: uid });
  }
  return true;
}

export async function deleteGroup(groupId: number, ownerId: number): Promise<boolean> {
  await ensureDbReady();
  if (activeDriver === 'mysql' && pool) {
    const [res] = await pool.execute<mysql.ResultSetHeader>(
      'DELETE FROM user_groups WHERE id = ? AND owner_id = ?',
      [groupId, ownerId]
    );
    if (res.affectedRows > 0) {
      await pool.execute("DELETE FROM list_shares WHERE target_type = 'group' AND target_id = ?", [groupId]);
      return true;
    }
    return false;
  }
  const before = mem.groups.length;
  mem.groups = mem.groups.filter((g) => !(g.id === groupId && g.ownerId === ownerId));
  if (mem.groups.length === before) return false;
  mem.groupMembers = mem.groupMembers.filter((m) => m.groupId !== groupId);
  mem.listShares = mem.listShares.filter((s) => !(s.targetType === 'group' && s.targetId === groupId));
  return true;
}

// ---------- LISTS ----------
async function getUserMemberGroupIds(userId: number): Promise<Set<number>> {
  if (activeDriver === 'mysql' && pool) {
    const [rows] = await pool.execute<mysql.RowDataPacket[]>(
      'SELECT g.id FROM user_groups g LEFT JOIN group_members gm ON gm.group_id = g.id WHERE g.owner_id = ? OR gm.user_id = ?',
      [userId, userId]
    );
    return new Set(rows.map((r) => Number(r.id)));
  }
  const set = new Set<number>();
  for (const g of mem.groups) {
    if (g.ownerId === userId) set.add(g.id);
  }
  for (const m of mem.groupMembers) {
    if (m.userId === userId) set.add(m.groupId);
  }
  return set;
}

export async function getVisibleLists(userId: number): Promise<MovieList[]> {
  await ensureDbReady();
  const users = await getAllUsers();
  const userMap = new Map(users.map((u) => [u.id, u]));
  const myGroupIds = await getUserMemberGroupIds(userId);

  let rawLists: Array<{ id: number; name: string; description: string; ownerId: number; shareScope: ShareScope; createdAt: string }> = [];
  let rawShares: Array<{ id: number; listId: number; targetType: 'user' | 'group'; targetId: number }> = [];
  let groupNameMap = new Map<number, string>();
  let movieCounts = new Map<number, { total: number; watched: number }>();

  if (activeDriver === 'mysql' && pool) {
    const [lRows] = await pool.query<mysql.RowDataPacket[]>(
      'SELECT id, name, description, owner_id, share_scope, created_at FROM movie_lists ORDER BY created_at ASC'
    );
    rawLists = lRows.map((r) => ({
      id: Number(r.id),
      name: String(r.name),
      description: String(r.description || ''),
      ownerId: Number(r.owner_id),
      shareScope: r.share_scope as ShareScope,
      createdAt: new Date(r.created_at).toISOString(),
    }));
    const [sRows] = await pool.query<mysql.RowDataPacket[]>(
      'SELECT id, list_id, target_type, target_id FROM list_shares'
    );
    rawShares = sRows.map((r) => ({
      id: Number(r.id),
      listId: Number(r.list_id),
      targetType: r.target_type as 'user' | 'group',
      targetId: Number(r.target_id),
    }));
    const [gRows] = await pool.query<mysql.RowDataPacket[]>('SELECT id, name FROM user_groups');
    for (const g of gRows) groupNameMap.set(Number(g.id), String(g.name));
    const [cRows] = await pool.execute<mysql.RowDataPacket[]>(
      `SELECT mlm.list_id,
              COUNT(DISTINCT m.id) AS total,
              COUNT(DISTINCT CASE WHEN mws.watched = 1 THEN m.id ELSE NULL END) AS watched
       FROM movie_list_memberships mlm
       JOIN movies m ON m.id = mlm.movie_id
       LEFT JOIN movie_watched_states mws ON mws.movie_id = m.id AND mws.user_id = ?
       GROUP BY mlm.list_id`,
      [userId]
    );
    for (const c of cRows) {
      movieCounts.set(Number(c.list_id), { total: Number(c.total || 0), watched: Number(c.watched || 0) });
    }
  } else {
    rawLists = [...mem.lists];
    rawShares = [...mem.listShares];
    for (const g of mem.groups) groupNameMap.set(g.id, g.name);
    const movieById = new Map(mem.movies.map((m) => [m.id, m]));
    const watchedByUser = new Set(
      mem.movieWatchedStates
        .filter((w) => w.userId === userId && w.watched)
        .map((w) => w.movieId)
    );
    const countedPerList = new Map<number, Set<number>>();
    for (const mlm of mem.movieListMemberships) {
      const m = movieById.get(mlm.movieId);
      if (!m) continue;
      let seen = countedPerList.get(mlm.listId);
      if (!seen) {
        seen = new Set<number>();
        countedPerList.set(mlm.listId, seen);
      }
      if (seen.has(m.id)) continue;
      seen.add(m.id);
      const cur = movieCounts.get(mlm.listId) || { total: 0, watched: 0 };
      cur.total += 1;
      if (watchedByUser.has(m.id)) cur.watched += 1;
      movieCounts.set(mlm.listId, cur);
    }
  }

  const visible: MovieList[] = [];
  for (const l of rawLists) {
    const sharesForList: ListShare[] = rawShares
      .filter((s) => s.listId === l.id)
      .map((s) => ({
        id: s.id,
        listId: s.listId,
        targetType: s.targetType,
        targetId: s.targetId,
        targetName:
          s.targetType === 'user'
            ? userMap.get(s.targetId)?.name || 'User'
            : groupNameMap.get(s.targetId) || 'Group',
      }));

    const isOwner = l.ownerId === userId;
    const sharedDirectly = sharesForList.some((s) => s.targetType === 'user' && s.targetId === userId);
    const matchingGroup = sharesForList.find((s) => s.targetType === 'group' && myGroupIds.has(s.targetId));
    const sharedWithAll = l.shareScope === 'all';

    if (!isOwner && !sharedWithAll && !sharedDirectly && !matchingGroup) {
      continue;
    }

    const ownerName = userMap.get(l.ownerId)?.name || 'Unknown';
    let sharedReason = '';
    if (!isOwner) {
      if (matchingGroup) {
        sharedReason = `Shared by ${ownerName} · Group: ${matchingGroup.targetName}`;
      } else if (sharedDirectly) {
        sharedReason = `Shared with you by ${ownerName}`;
      } else {
        sharedReason = `Shared with everyone by ${ownerName}`;
      }
    } else if (l.shareScope === 'all') {
      sharedReason = 'Shared with everyone';
    } else if (sharesForList.length > 0) {
      sharedReason = `Shared with ${sharesForList.length} ${sharesForList.length === 1 ? 'recipient' : 'recipients'}`;
    }

    const counts = movieCounts.get(l.id) || { total: 0, watched: 0 };
    visible.push({
      id: l.id,
      name: l.name,
      description: l.description,
      ownerId: l.ownerId,
      ownerName,
      shareScope: l.shareScope,
      shares: sharesForList,
      isSharedWithMe: !isOwner,
      sharedReason,
      movieCount: counts.total,
      watchedCount: counts.watched,
      createdAt: l.createdAt,
    });
  }

  return visible.sort((a, b) => Number(a.isSharedWithMe) - Number(b.isSharedWithMe) || a.name.localeCompare(b.name));
}

export async function canUserSeeList(userId: number, listId: number): Promise<boolean> {
  const lists = await getVisibleLists(userId);
  return lists.some((l) => l.id === listId);
}

export async function createList(
  ownerId: number,
  name: string,
  description: string,
  shareScope: ShareScope,
  shares: Array<{ targetType: 'user' | 'group'; targetId: number }> = []
): Promise<MovieList> {
  await ensureDbReady();
  let listId: number;
  if (activeDriver === 'mysql' && pool) {
    const [result] = await pool.execute<mysql.ResultSetHeader>(
      'INSERT INTO movie_lists (name, description, owner_id, share_scope) VALUES (?, ?, ?, ?)',
      [name.trim(), description.trim(), ownerId, shareScope]
    );
    listId = result.insertId;
    if (shareScope === 'custom') {
      for (const s of shares) {
        await pool.execute(
          'INSERT IGNORE INTO list_shares (list_id, target_type, target_id) VALUES (?, ?, ?)',
          [listId, s.targetType, s.targetId]
        );
      }
    }
  } else {
    listId = nextId('lists');
    mem.lists.push({
      id: listId,
      name: name.trim(),
      description: description.trim(),
      ownerId,
      shareScope,
      createdAt: nowIso(),
    });
    if (shareScope === 'custom') {
      for (const s of shares) {
        mem.listShares.push({ id: nextId('listShares'), listId, targetType: s.targetType, targetId: s.targetId });
      }
    }
  }
  const lists = await getVisibleLists(ownerId);
  return lists.find((l) => l.id === listId)!;
}

export async function updateList(
  listId: number,
  ownerId: number,
  name: string,
  description: string,
  shareScope: ShareScope,
  shares: Array<{ targetType: 'user' | 'group'; targetId: number }>
): Promise<boolean> {
  await ensureDbReady();
  if (activeDriver === 'mysql' && pool) {
    const [rows] = await pool.execute<mysql.RowDataPacket[]>(
      'SELECT owner_id FROM movie_lists WHERE id = ? LIMIT 1',
      [listId]
    );
    if (!rows[0] || Number(rows[0].owner_id) !== ownerId) return false;
    await pool.execute(
      'UPDATE movie_lists SET name = ?, description = ?, share_scope = ? WHERE id = ?',
      [name.trim(), description.trim(), shareScope, listId]
    );
    await pool.execute('DELETE FROM list_shares WHERE list_id = ?', [listId]);
    if (shareScope === 'custom') {
      for (const s of shares) {
        await pool.execute(
          'INSERT IGNORE INTO list_shares (list_id, target_type, target_id) VALUES (?, ?, ?)',
          [listId, s.targetType, s.targetId]
        );
      }
    }
    return true;
  }
  const l = mem.lists.find((x) => x.id === listId && x.ownerId === ownerId);
  if (!l) return false;
  l.name = name.trim();
  l.description = description.trim();
  l.shareScope = shareScope;
  mem.listShares = mem.listShares.filter((s) => s.listId !== listId);
  if (shareScope === 'custom') {
    for (const s of shares) {
      mem.listShares.push({ id: nextId('listShares'), listId, targetType: s.targetType, targetId: s.targetId });
    }
  }
  return true;
}

export async function deleteList(listId: number, ownerId: number, isAdmin: boolean): Promise<boolean> {
  await ensureDbReady();
  if (activeDriver === 'mysql' && pool) {
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      const [ownerRows] = isAdmin
        ? await conn.execute<mysql.RowDataPacket[]>('SELECT id FROM movie_lists WHERE id = ? LIMIT 1', [listId])
        : await conn.execute<mysql.RowDataPacket[]>(
            'SELECT id FROM movie_lists WHERE id = ? AND owner_id = ? LIMIT 1',
            [listId, ownerId]
          );
      if (!ownerRows[0]) {
        await conn.rollback();
        return false;
      }

      // Re-home any movie whose primary list is being deleted if it also belongs to another list
      const [rehomeRows] = await conn.execute<mysql.RowDataPacket[]>(
        `SELECT m.id AS movie_id, MIN(mlm.list_id) AS next_list_id
         FROM movies m
         JOIN movie_list_memberships mlm ON mlm.movie_id = m.id AND mlm.list_id <> ?
         WHERE m.list_id = ?
         GROUP BY m.id`,
        [listId, listId]
      );
      for (const row of rehomeRows) {
        await conn.execute('UPDATE movies SET list_id = ? WHERE id = ?', [
          Number(row.next_list_id),
          Number(row.movie_id),
        ]);
      }

      const [res] = await conn.execute<mysql.ResultSetHeader>('DELETE FROM movie_lists WHERE id = ?', [listId]);
      await conn.commit();
      return res.affectedRows > 0;
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  }
  const target = mem.lists.find((l) => l.id === listId && (isAdmin || l.ownerId === ownerId));
  if (!target) return false;
  mem.lists = mem.lists.filter((l) => l.id !== listId);
  mem.listShares = mem.listShares.filter((s) => s.listId !== listId);
  mem.movieListMemberships = mem.movieListMemberships.filter((mlm) => mlm.listId !== listId);
  const removedMovieIds = new Set<number>();
  for (const m of mem.movies) {
    if (m.listId === listId) {
      const remaining = mem.movieListMemberships.find((mlm) => mlm.movieId === m.id);
      if (remaining) {
        m.listId = remaining.listId;
      } else {
        removedMovieIds.add(m.id);
      }
    }
  }
  mem.movies = mem.movies.filter((m) => !removedMovieIds.has(m.id));
  mem.reviews = mem.reviews.filter((r) => !removedMovieIds.has(r.movieId));
  mem.movieWatchedStates = mem.movieWatchedStates.filter((w) => !removedMovieIds.has(w.movieId));
  return true;
}

// ---------- MOVIES ----------
export interface MovieInput {
  listId: number;
  listIds?: number[];
  title: string;
  year?: number | null;
  director?: string;
  genre?: string;
  runtimeMinutes?: number | null;
  synopsis?: string;
  posterUrl?: string;
  imdbId?: string;
  imdbUrl?: string;
  platformId?: number | null;
  platformUrl?: string;
  physicalLocation?: string;
  barcode?: string;
  watched?: boolean;
}

export async function getVisibleMovies(userId: number, filterListId?: number): Promise<Movie[]> {
  await ensureDbReady();
  const visibleLists = await getVisibleLists(userId);
  const listMap = new Map(visibleLists.map((l) => [l.id, l]));
  const allowedListIds = filterListId
    ? visibleLists.filter((l) => l.id === filterListId).map((l) => l.id)
    : visibleLists.map((l) => l.id);

  if (allowedListIds.length === 0) return [];

  const users = await getAllUsers();
  const userMap = new Map(users.map((u) => [u.id, u]));
  const platforms = await getAllPlatforms();
  const platformMap = new Map(platforms.map((p) => [p.id, p]));

  let rawMovies: Array<{
    id: number;
    listId: number;
    addedBy: number;
    title: string;
    year: number | null;
    director: string;
    genre: string;
    runtimeMinutes: number | null;
    synopsis: string;
    posterUrl: string;
    imdbId: string;
    imdbUrl: string;
    platformId: number | null;
    platformUrl: string;
    physicalLocation: string;
    barcode: string;
    watched: boolean;
    watchedAt: string | null;
    createdAt: string;
  }> = [];
  let rawReviews: MovieReview[] = [];
  const membershipsByMovie = new Map<number, number[]>();
  const watchedStateByMovie = new Map<number, { watched: boolean; watchedAt: string | null }>();

  if (activeDriver === 'mysql' && pool) {
    const placeholders = allowedListIds.map(() => '?').join(',');
    const [mRows] = await pool.execute<mysql.RowDataPacket[]>(
      `SELECT DISTINCT m.id, m.list_id, m.added_by, m.title, m.year, m.director, m.genre, m.runtime_minutes, m.synopsis,
              m.poster_url, m.imdb_id, m.imdb_url, m.platform_id, m.platform_url, m.physical_location,
              m.barcode, m.watched, m.watched_at, m.created_at
       FROM movies m
       JOIN movie_list_memberships mlm ON mlm.movie_id = m.id
       WHERE mlm.list_id IN (${placeholders})
       ORDER BY m.created_at DESC`,
      allowedListIds
    );
    rawMovies = mRows.map((r) => ({
      id: Number(r.id),
      listId: Number(r.list_id),
      addedBy: Number(r.added_by),
      title: String(r.title),
      year: r.year !== null ? Number(r.year) : null,
      director: String(r.director || ''),
      genre: String(r.genre || ''),
      runtimeMinutes: r.runtime_minutes !== null ? Number(r.runtime_minutes) : null,
      synopsis: String(r.synopsis || ''),
      posterUrl: String(r.poster_url || ''),
      imdbId: String(r.imdb_id || ''),
      imdbUrl: String(r.imdb_url || ''),
      platformId: r.platform_id !== null ? Number(r.platform_id) : null,
      platformUrl: String(r.platform_url || ''),
      physicalLocation: String(r.physical_location || ''),
      barcode: String(r.barcode || ''),
      watched: false,
      watchedAt: null,
      createdAt: new Date(r.created_at).toISOString(),
    }));

    if (rawMovies.length > 0) {
      const mIds = rawMovies.map((m) => m.id);
      const mp = mIds.map(() => '?').join(',');
      const [mlmRows] = await pool.execute<mysql.RowDataPacket[]>(
        `SELECT movie_id, list_id FROM movie_list_memberships WHERE movie_id IN (${mp})`,
        mIds
      );
      for (const row of mlmRows) {
        const mid = Number(row.movie_id);
        const lid = Number(row.list_id);
        const arr = membershipsByMovie.get(mid) || [];
        arr.push(lid);
        membershipsByMovie.set(mid, arr);
      }

      const [wRows] = await pool.execute<mysql.RowDataPacket[]>(
        `SELECT movie_id, watched, watched_at
         FROM movie_watched_states
         WHERE user_id = ? AND movie_id IN (${mp})`,
        [userId, ...mIds]
      );
      for (const row of wRows) {
        watchedStateByMovie.set(Number(row.movie_id), {
          watched: Number(row.watched) === 1,
          watchedAt: row.watched_at ? new Date(row.watched_at).toISOString() : null,
        });
      }

      const [rRows] = await pool.execute<mysql.RowDataPacket[]>(
        `SELECT id, movie_id, user_id, rating, comment, created_at, updated_at
         FROM movie_reviews WHERE movie_id IN (${mp})`,
        mIds
      );
      rawReviews = rRows.map((r) => ({
        id: Number(r.id),
        movieId: Number(r.movie_id),
        userId: Number(r.user_id),
        userName: userMap.get(Number(r.user_id))?.name || 'Member',
        rating: Number(r.rating),
        comment: String(r.comment || ''),
        createdAt: new Date(r.created_at).toISOString(),
        updatedAt: new Date(r.updated_at).toISOString(),
      }));
    }
  } else {
    const allowedSet = new Set(allowedListIds);
    const matchingMovieIds = new Set<number>();
    for (const mlm of mem.movieListMemberships) {
      if (allowedSet.has(mlm.listId)) matchingMovieIds.add(mlm.movieId);
    }
    rawMovies = mem.movies
      .filter((m) => matchingMovieIds.has(m.id))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((m) => ({ ...m, watched: false, watchedAt: null }));
    const mSet = new Set(rawMovies.map((m) => m.id));
    for (const mlm of mem.movieListMemberships) {
      if (!mSet.has(mlm.movieId)) continue;
      const arr = membershipsByMovie.get(mlm.movieId) || [];
      arr.push(mlm.listId);
      membershipsByMovie.set(mlm.movieId, arr);
    }
    for (const w of mem.movieWatchedStates) {
      if (w.userId === userId && mSet.has(w.movieId)) {
        watchedStateByMovie.set(w.movieId, {
          watched: w.watched,
          watchedAt: w.watchedAt,
        });
      }
    }
    rawReviews = mem.reviews
      .filter((r) => mSet.has(r.movieId))
      .map((r) => ({ ...r, userName: userMap.get(r.userId)?.name || r.userName }));
  }

  const reviewsByMovie = new Map<number, MovieReview[]>();
  for (const rev of rawReviews) {
    const arr = reviewsByMovie.get(rev.movieId) || [];
    arr.push(rev);
    reviewsByMovie.set(rev.movieId, arr);
  }

  return rawMovies.map((m) => {
    const plat = m.platformId ? platformMap.get(m.platformId) : undefined;
    const revs = reviewsByMovie.get(m.id) || [];
    const avg = revs.length > 0 ? Math.round((revs.reduce((acc, r) => acc + r.rating, 0) / revs.length) * 10) / 10 : null;
    const userReview = revs.find((r) => r.userId === userId) || null;

    // Only expose list memberships visible to the requesting user
    const rawMemberships = membershipsByMovie.get(m.id) || [m.listId];
    const visibleMembershipIds = Array.from(
      new Set(rawMemberships.filter((lid) => listMap.has(lid)))
    );
    visibleMembershipIds.sort((a, b) => {
      if (a === m.listId) return -1;
      if (b === m.listId) return 1;
      return (listMap.get(a)?.name || '').localeCompare(listMap.get(b)?.name || '');
    });
    const primaryVisibleListId = visibleMembershipIds[0] ?? m.listId;
    const visibleMembershipNames = visibleMembershipIds.map(
      (lid) => listMap.get(lid)?.name || 'Shelf'
    );

    const ws = watchedStateByMovie.get(m.id);
    return {
      ...m,
      watched: Boolean(ws?.watched),
      watchedAt: ws?.watchedAt || null,
      listId: primaryVisibleListId,
      listName: listMap.get(primaryVisibleListId)?.name || 'Shelf',
      listIds: visibleMembershipIds,
      listNames: visibleMembershipNames,
      addedByName: userMap.get(m.addedBy)?.name || 'Member',
      platformName: plat?.name || (m.physicalLocation ? 'Physical Copy' : 'Unassigned'),
      platformType: plat?.type || (m.physicalLocation ? 'physical' : 'streaming'),
      avgRating: avg,
      reviewCount: revs.length,
      userReview,
    };
  });
}

export async function getMovieByIdForUser(userId: number, movieId: number): Promise<Movie | null> {
  const all = await getVisibleMovies(userId);
  return all.find((m) => m.id === movieId) || null;
}

export async function findRecommendationIdForUserAndMovie(
  userId: number,
  movieId: number,
  preferredRecId?: number
): Promise<number | null> {
  await ensureDbReady();
  if (activeDriver === 'mysql' && pool) {
    if (preferredRecId && preferredRecId > 0) {
      const [prefRows] = await pool.execute<mysql.RowDataPacket[]>(
        `SELECT id FROM recommendations
         WHERE id = ? AND movie_id = ? AND (to_user_id = ? OR from_user_id = ?)
         LIMIT 1`,
        [preferredRecId, movieId, userId, userId]
      );
      if (prefRows.length > 0) return Number(prefRows[0].id);
    }
    const [rows] = await pool.execute<mysql.RowDataPacket[]>(
      `SELECT id FROM recommendations
       WHERE movie_id = ? AND (to_user_id = ? OR from_user_id = ?)
       ORDER BY (to_user_id = ?) DESC, (status = 'pending') DESC, id DESC
       LIMIT 1`,
      [movieId, userId, userId, userId]
    );
    return rows.length > 0 ? Number(rows[0].id) : null;
  }

  if (preferredRecId && preferredRecId > 0) {
    const pref = mem.recommendations.find(
      (r) =>
        r.id === preferredRecId &&
        r.movieId === movieId &&
        (r.toUserId === userId || r.fromUserId === userId)
    );
    if (pref) return pref.id;
  }

  const matches = mem.recommendations
    .filter((r) => r.movieId === movieId && (r.toUserId === userId || r.fromUserId === userId))
    .sort((a, b) => {
      const aTo = a.toUserId === userId ? 1 : 0;
      const bTo = b.toUserId === userId ? 1 : 0;
      if (aTo !== bTo) return bTo - aTo;
      const aPend = a.status === 'pending' ? 1 : 0;
      const bPend = b.status === 'pending' ? 1 : 0;
      if (aPend !== bPend) return bPend - aPend;
      return b.id - a.id;
    });
  return matches.length > 0 ? matches[0].id : null;
}

export async function getSuggestedMoviePreview(movieId: number): Promise<Movie | null> {
  await ensureDbReady();
  if (activeDriver === 'mysql' && pool) {
    const [rows] = await pool.execute<mysql.RowDataPacket[]>(
      `SELECT m.id, m.added_by, m.title, m.year, m.director, m.genre, m.runtime_minutes,
              m.synopsis, m.poster_url, m.imdb_id, m.imdb_url, m.platform_id, m.platform_url,
              m.created_at,
              u.name AS added_by_name,
              p.name AS platform_name,
              p.type AS platform_type
       FROM movies m
       LEFT JOIN users u ON u.id = m.added_by
       LEFT JOIN platforms p ON p.id = m.platform_id
       WHERE m.id = ?
       LIMIT 1`,
      [movieId]
    );
    const r = rows[0];
    if (!r) return null;

    const [revRows] = await pool.execute<mysql.RowDataPacket[]>(
      'SELECT COUNT(*) AS cnt, AVG(rating) AS avg_rating FROM movie_reviews WHERE movie_id = ?',
      [movieId]
    );
    const reviewCount = Number(revRows[0]?.cnt || 0);
    const avgRating =
      reviewCount > 0 && revRows[0]?.avg_rating != null
        ? Math.round(Number(revRows[0].avg_rating) * 10) / 10
        : null;

    return {
      id: Number(r.id),
      listId: 0,
      listName: 'Suggested Movie',
      listIds: [],
      listNames: ['Suggested Movie'],
      addedBy: Number(r.added_by),
      addedByName: String(r.added_by_name || 'Unknown'),
      title: String(r.title),
      year: r.year === null || r.year === undefined ? null : Number(r.year),
      director: String(r.director || ''),
      genre: String(r.genre || ''),
      runtimeMinutes:
        r.runtime_minutes === null || r.runtime_minutes === undefined
          ? null
          : Number(r.runtime_minutes),
      synopsis: String(r.synopsis || ''),
      posterUrl: String(r.poster_url || ''),
      imdbId: String(r.imdb_id || ''),
      imdbUrl: String(r.imdb_url || ''),
      platformId:
        r.platform_id === null || r.platform_id === undefined ? null : Number(r.platform_id),
      platformName: String(r.platform_name || 'Unassigned'),
      platformType: (r.platform_type as 'streaming' | 'physical' | 'digital') || 'streaming',
      platformUrl: String(r.platform_url || ''),
      physicalLocation: '',
      barcode: '',
      watched: false,
      watchedAt: null,
      avgRating,
      reviewCount,
      userReview: null,
      createdAt: new Date(r.created_at).toISOString(),
      isSuggestedOnly: true,
    };
  }

  const m = mem.movies.find((x) => x.id === movieId);
  if (!m) return null;
  const addedByUser = mem.users.find((u) => u.id === m.addedBy);
  const platform = m.platformId ? mem.platforms.find((p) => p.id === m.platformId) : null;
  const revs = mem.reviews.filter((rv) => rv.movieId === m.id);
  const avgRating =
    revs.length > 0
      ? Math.round((revs.reduce((acc, rv) => acc + rv.rating, 0) / revs.length) * 10) / 10
      : null;

  return {
    id: m.id,
    listId: 0,
    listName: 'Suggested Movie',
    listIds: [],
    listNames: ['Suggested Movie'],
    addedBy: m.addedBy,
    addedByName: addedByUser?.name || 'Unknown',
    title: m.title,
    year: m.year,
    director: m.director,
    genre: m.genre,
    runtimeMinutes: m.runtimeMinutes,
    synopsis: m.synopsis,
    posterUrl: m.posterUrl,
    imdbId: m.imdbId,
    imdbUrl: m.imdbUrl,
    platformId: m.platformId,
    platformName: platform?.name || 'Unassigned',
    platformType: platform?.type || 'streaming',
    platformUrl: m.platformUrl,
    physicalLocation: '',
    barcode: '',
    watched: false,
    watchedAt: null,
    avgRating,
    reviewCount: revs.length,
    userReview: null,
    createdAt: m.createdAt,
    isSuggestedOnly: true,
  };
}

export async function createMovie(userId: number, input: MovieInput): Promise<Movie> {
  await ensureDbReady();
  const targetListIds = normalizeListIdArray(input.listIds, input.listId);
  const primaryListId = targetListIds[0] ?? input.listId;
  const watched = Boolean(input.watched);
  const watchedAt = watched ? new Date() : null;
  let movieId: number;

  if (activeDriver === 'mysql' && pool) {
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      const [result] = await conn.execute<mysql.ResultSetHeader>(
        `INSERT INTO movies (
          list_id, added_by, title, year, director, genre, runtime_minutes, synopsis,
          poster_url, imdb_id, imdb_url, platform_id, platform_url, physical_location,
          barcode, watched, watched_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          primaryListId,
          userId,
          input.title.trim(),
          input.year ?? null,
          (input.director || '').trim(),
          (input.genre || '').trim(),
          input.runtimeMinutes ?? null,
          (input.synopsis || '').trim(),
          (input.posterUrl || '').trim(),
          (input.imdbId || '').trim(),
          (input.imdbUrl || '').trim(),
          input.platformId ?? null,
          (input.platformUrl || '').trim(),
          (input.physicalLocation || '').trim(),
          (input.barcode || '').trim(),
          watched ? 1 : 0,
          watchedAt,
        ]
      );
      movieId = result.insertId;
      for (const lid of targetListIds) {
        await conn.execute(
          'INSERT IGNORE INTO movie_list_memberships (movie_id, list_id) VALUES (?, ?)',
          [movieId, lid]
        );
      }
      await conn.commit();
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  } else {
    movieId = nextId('movies');
    mem.movies.push({
      id: movieId,
      listId: primaryListId,
      addedBy: userId,
      title: input.title.trim(),
      year: input.year ?? null,
      director: (input.director || '').trim(),
      genre: (input.genre || '').trim(),
      runtimeMinutes: input.runtimeMinutes ?? null,
      synopsis: (input.synopsis || '').trim(),
      posterUrl: (input.posterUrl || '').trim(),
      imdbId: (input.imdbId || '').trim(),
      imdbUrl: (input.imdbUrl || '').trim(),
      platformId: input.platformId ?? null,
      platformUrl: (input.platformUrl || '').trim(),
      physicalLocation: (input.physicalLocation || '').trim(),
      barcode: (input.barcode || '').trim(),
      watched,
      watchedAt: watchedAt ? watchedAt.toISOString() : null,
      createdAt: nowIso(),
    });
    for (const lid of targetListIds) {
      if (!mem.movieListMemberships.some((x) => x.movieId === movieId && x.listId === lid)) {
        mem.movieListMemberships.push({ movieId, listId: lid });
      }
    }
  }

  if (watched) {
    await setMovieWatchedForUser(userId, movieId, true, primaryListId);
  }

  return (await getMovieByIdForUser(userId, movieId))!;
}

async function getListMemberUserIds(listId: number): Promise<number[]> {
  if (activeDriver === 'mysql' && pool) {
    const [lRows] = await pool.execute<mysql.RowDataPacket[]>(
      'SELECT owner_id, share_scope FROM movie_lists WHERE id = ? LIMIT 1',
      [listId]
    );
    if (lRows.length === 0) return [];
    const ownerId = Number(lRows[0].owner_id);
    const shareScope = lRows[0].share_scope as ShareScope;
    const memberIds = new Set<number>([ownerId]);
    if (shareScope === 'all') {
      const [uRows] = await pool.query<mysql.RowDataPacket[]>('SELECT id FROM users');
      for (const u of uRows) memberIds.add(Number(u.id));
    } else if (shareScope === 'custom') {
      const [directRows] = await pool.execute<mysql.RowDataPacket[]>(
        "SELECT target_id FROM list_shares WHERE list_id = ? AND target_type = 'user'",
        [listId]
      );
      for (const r of directRows) memberIds.add(Number(r.target_id));
      const [groupMemberRows] = await pool.execute<mysql.RowDataPacket[]>(
        `SELECT gm.user_id
         FROM list_shares ls
         JOIN group_members gm ON gm.group_id = ls.target_id
         WHERE ls.list_id = ? AND ls.target_type = 'group'`,
        [listId]
      );
      for (const r of groupMemberRows) memberIds.add(Number(r.user_id));
    }
    return Array.from(memberIds);
  }

  const list = mem.lists.find((l) => l.id === listId);
  if (!list) return [];
  const memberIds = new Set<number>([list.ownerId]);
  if (list.shareScope === 'all') {
    for (const u of mem.users) memberIds.add(u.id);
  } else if (list.shareScope === 'custom') {
    for (const s of mem.listShares) {
      if (s.listId !== listId) continue;
      if (s.targetType === 'user') {
        memberIds.add(s.targetId);
      } else {
        for (const gm of mem.groupMembers) {
          if (gm.groupId === s.targetId) memberIds.add(gm.userId);
        }
      }
    }
  }
  return Array.from(memberIds);
}

export async function getMovieSharedViewers(
  userId: number,
  movieId: number,
  contextListId?: number
): Promise<{ sharedUsers: SharedViewer[]; sharedShelfNames: string[] } | null> {
  await ensureDbReady();
  const visibleLists = await getVisibleLists(userId);
  const existing = await getMovieByIdForUser(userId, movieId);
  if (!existing) return null;

  const listMap = new Map(visibleLists.map((l) => [l.id, l]));
  const movieVisibleListIds = existing.listIds.length > 0 ? existing.listIds : [existing.listId];

  const sharedShelves: MovieList[] = [];
  if (contextListId && Number.isInteger(contextListId) && contextListId > 0) {
    const ctx = listMap.get(contextListId);
    if (ctx && movieVisibleListIds.includes(ctx.id) && ctx.shareScope !== 'private') {
      sharedShelves.push(ctx);
    }
  } else {
    for (const lid of movieVisibleListIds) {
      const l = listMap.get(lid);
      if (l && l.shareScope !== 'private') {
        sharedShelves.push(l);
      }
    }
  }

  if (sharedShelves.length === 0) {
    return { sharedUsers: [], sharedShelfNames: [] };
  }

  const memberIds = new Set<number>();
  for (const shelf of sharedShelves) {
    const members = await getListMemberUserIds(shelf.id);
    for (const mid of members) {
      if (mid !== userId) memberIds.add(mid);
    }
  }

  if (memberIds.size === 0) {
    return {
      sharedUsers: [],
      sharedShelfNames: sharedShelves.map((s) => s.name),
    };
  }

  const allUsers = await getAllUsers();
  const watchedMap = new Map<number, { watched: boolean; watchedAt: string | null }>();
  if (activeDriver === 'mysql' && pool) {
    const [wRows] = await pool.execute<mysql.RowDataPacket[]>(
      'SELECT user_id, watched, watched_at FROM movie_watched_states WHERE movie_id = ?',
      [movieId]
    );
    for (const r of wRows) {
      watchedMap.set(Number(r.user_id), {
        watched: Number(r.watched) === 1,
        watchedAt: r.watched_at ? new Date(r.watched_at).toISOString() : null,
      });
    }
  } else {
    for (const w of mem.movieWatchedStates) {
      if (w.movieId === movieId) {
        watchedMap.set(w.userId, { watched: w.watched, watchedAt: w.watchedAt });
      }
    }
  }

  const sharedUsers: SharedViewer[] = allUsers
    .filter((u) => memberIds.has(u.id))
    .map((u) => {
      const ws = watchedMap.get(u.id);
      return {
        id: u.id,
        name: u.name,
        email: u.email,
        watched: Boolean(ws?.watched),
        watchedAt: ws?.watchedAt || null,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));

  return {
    sharedUsers,
    sharedShelfNames: sharedShelves.map((s) => s.name),
  };
}

export async function setMovieWatchedForUser(
  userId: number,
  movieId: number,
  watched: boolean,
  contextListId?: number,
  coViewerIds?: number[],
  watchedAtOverride?: Date
): Promise<{
  movie: Movie;
  markedUserIds: number[];
  markedUserCount: number;
  syncedUserCount: number;
  sharedShelfSynced: boolean;
} | null> {
  await ensureDbReady();
  const existing = await getMovieByIdForUser(userId, movieId);
  if (!existing) return null;

  const targetUserIds = new Set<number>([userId]);

  if (watched && Array.isArray(coViewerIds) && coViewerIds.length > 0) {
    // Only allow marking co-viewers who actually share a visible shared shelf for this movie
    const sharedInfo = await getMovieSharedViewers(userId, movieId, contextListId);
    const allowedIds = new Set((sharedInfo?.sharedUsers || []).map((u) => u.id));
    for (const rawId of coViewerIds) {
      const uid = Number(rawId);
      if (Number.isInteger(uid) && uid > 0 && allowedIds.has(uid)) {
        targetUserIds.add(uid);
      }
    }
  }

  const targets = Array.from(targetUserIds);
  const sharedShelfSynced = targets.length > 1;
  const watchedAtDate = watched ? (watchedAtOverride || new Date()) : null;
  const watchedAtIso = watchedAtDate ? watchedAtDate.toISOString() : null;
  const forceDateUpdate = Boolean(watched && watchedAtOverride);

  if (activeDriver === 'mysql' && pool) {
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      for (const uid of targets) {
        await conn.execute(
          forceDateUpdate
            ? `INSERT INTO movie_watched_states (movie_id, user_id, watched, watched_at)
               VALUES (?, ?, ?, ?)
               ON DUPLICATE KEY UPDATE
                 watched = VALUES(watched),
                 watched_at = VALUES(watched_at)`
            : `INSERT INTO movie_watched_states (movie_id, user_id, watched, watched_at)
               VALUES (?, ?, ?, ?)
               ON DUPLICATE KEY UPDATE
                 watched = VALUES(watched),
                 watched_at = CASE WHEN VALUES(watched) = 1 THEN COALESCE(watched_at, VALUES(watched_at)) ELSE NULL END`,
          [movieId, uid, watched ? 1 : 0, watchedAtDate]
        );
      }
      await conn.commit();
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  } else {
    for (const uid of targets) {
      const idx = mem.movieWatchedStates.findIndex(
        (w) => w.movieId === movieId && w.userId === uid
      );
      if (idx >= 0) {
        mem.movieWatchedStates[idx] = {
          movieId,
          userId: uid,
          watched,
          watchedAt: watched
            ? forceDateUpdate
              ? watchedAtIso
              : mem.movieWatchedStates[idx].watchedAt || watchedAtIso
            : null,
        };
      } else {
        mem.movieWatchedStates.push({
          movieId,
          userId: uid,
          watched,
          watchedAt: watchedAtIso,
        });
      }
    }
  }

  const updated = (await getMovieByIdForUser(userId, movieId))!;
  return {
    movie: updated,
    markedUserIds: targets,
    markedUserCount: targets.length,
    syncedUserCount: targets.length,
    sharedShelfSynced,
  };
}

export async function updateMovie(
  userId: number,
  movieId: number,
  input: Partial<MovieInput>,
  isAdmin = false
): Promise<Movie | null> {
  const existing = await getMovieByIdForUser(userId, movieId);
  if (!existing) return null;
  if (!isAdmin && existing.addedBy !== userId) return null;

  const visibleLists = await getVisibleLists(userId);
  const visibleSet = new Set(visibleLists.map((l) => l.id));

  let allCurrentListIds: number[] = [];
  let rawPrimaryListId = existing.listId;
  if (activeDriver === 'mysql' && pool) {
    const [mRows] = await pool.execute<mysql.RowDataPacket[]>(
      'SELECT list_id FROM movies WHERE id = ? LIMIT 1',
      [movieId]
    );
    if (!mRows[0]) return null;
    rawPrimaryListId = Number(mRows[0].list_id);
    const [mlmRows] = await pool.execute<mysql.RowDataPacket[]>(
      'SELECT list_id FROM movie_list_memberships WHERE movie_id = ?',
      [movieId]
    );
    allCurrentListIds = mlmRows.map((r) => Number(r.list_id));
  } else {
    const memMovie = mem.movies.find((x) => x.id === movieId);
    if (!memMovie) return null;
    rawPrimaryListId = memMovie.listId;
    allCurrentListIds = mem.movieListMemberships
      .filter((mlm) => mlm.movieId === movieId)
      .map((mlm) => mlm.listId);
  }
  if (allCurrentListIds.length === 0) allCurrentListIds = [rawPrimaryListId];

  // Preserve memberships on lists the current user cannot see (privacy & collaborator safety)
  const hiddenListIds = allCurrentListIds.filter((lid) => !visibleSet.has(lid));

  let nextVisibleListIds = existing.listIds.length > 0 ? existing.listIds : [existing.listId];
  const shouldSyncMemberships = input.listIds !== undefined || input.listId !== undefined;
  if (input.listIds !== undefined) {
    const requested = normalizeListIdArray(input.listIds);
    if (requested.length === 0) return null;
    if (requested.some((lid) => !visibleSet.has(lid))) return null;
    nextVisibleListIds = requested;
  } else if (input.listId !== undefined) {
    const target = Number(input.listId);
    if (!Number.isInteger(target) || target <= 0 || !visibleSet.has(target)) return null;
    if (target !== existing.listId) {
      nextVisibleListIds = Array.from(
        new Set([target, ...nextVisibleListIds.filter((lid) => lid !== existing.listId)])
      );
    }
  }

  const finalListIds = Array.from(new Set([...nextVisibleListIds, ...hiddenListIds]));
  const nextPrimaryListId = finalListIds.includes(rawPrimaryListId)
    ? rawPrimaryListId
    : finalListIds[0];

  const nextWatched = input.watched !== undefined ? Boolean(input.watched) : existing.watched;
  const nextWatchedAt = nextWatched ? (existing.watchedAt || nowIso()) : null;

  const merged = {
    listId: nextPrimaryListId,
    title: input.title !== undefined ? input.title.trim() : existing.title,
    year: input.year !== undefined ? input.year : existing.year,
    director: input.director !== undefined ? input.director.trim() : existing.director,
    genre: input.genre !== undefined ? input.genre.trim() : existing.genre,
    runtimeMinutes: input.runtimeMinutes !== undefined ? input.runtimeMinutes : existing.runtimeMinutes,
    synopsis: input.synopsis !== undefined ? input.synopsis.trim() : existing.synopsis,
    posterUrl: input.posterUrl !== undefined ? input.posterUrl.trim() : existing.posterUrl,
    imdbId: input.imdbId !== undefined ? input.imdbId.trim() : existing.imdbId,
    imdbUrl: input.imdbUrl !== undefined ? input.imdbUrl.trim() : existing.imdbUrl,
    platformId: input.platformId !== undefined ? input.platformId : existing.platformId,
    platformUrl: input.platformUrl !== undefined ? input.platformUrl.trim() : existing.platformUrl,
    physicalLocation: input.physicalLocation !== undefined ? input.physicalLocation.trim() : existing.physicalLocation,
    barcode: input.barcode !== undefined ? input.barcode.trim() : existing.barcode,
    watched: nextWatched,
    watchedAt: nextWatchedAt,
  };

  if (activeDriver === 'mysql' && pool) {
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      await conn.execute(
        `UPDATE movies SET
          list_id = ?, title = ?, year = ?, director = ?, genre = ?, runtime_minutes = ?,
          synopsis = ?, poster_url = ?, imdb_id = ?, imdb_url = ?, platform_id = ?,
          platform_url = ?, physical_location = ?, barcode = ?, watched = ?, watched_at = ?
         WHERE id = ?`,
        [
          merged.listId,
          merged.title,
          merged.year,
          merged.director,
          merged.genre,
          merged.runtimeMinutes,
          merged.synopsis,
          merged.posterUrl,
          merged.imdbId,
          merged.imdbUrl,
          merged.platformId,
          merged.platformUrl,
          merged.physicalLocation,
          merged.barcode,
          merged.watched ? 1 : 0,
          merged.watchedAt ? new Date(merged.watchedAt) : null,
          movieId,
        ]
      );
      if (shouldSyncMemberships) {
        await conn.execute('DELETE FROM movie_list_memberships WHERE movie_id = ?', [movieId]);
        for (const lid of finalListIds) {
          await conn.execute(
            'INSERT IGNORE INTO movie_list_memberships (movie_id, list_id) VALUES (?, ?)',
            [movieId, lid]
          );
        }
      }
      await conn.commit();
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  } else {
    const m = mem.movies.find((x) => x.id === movieId);
    if (m) Object.assign(m, merged);
    if (shouldSyncMemberships) {
      mem.movieListMemberships = mem.movieListMemberships.filter((mlm) => mlm.movieId !== movieId);
      for (const lid of finalListIds) {
        mem.movieListMemberships.push({ movieId, listId: lid });
      }
    }
  }

  if (input.watched !== undefined) {
    await setMovieWatchedForUser(userId, movieId, Boolean(input.watched));
  }

  return getMovieByIdForUser(userId, movieId);
}

export async function deleteMovie(userId: number, movieId: number, isAdmin: boolean): Promise<boolean> {
  const existing = await getMovieByIdForUser(userId, movieId);
  if (!existing) return false;

  if (!isAdmin && existing.addedBy !== userId) {
    let primaryListId = existing.listId;
    if (activeDriver === 'mysql' && pool) {
      const [rows] = await pool.execute<mysql.RowDataPacket[]>(
        'SELECT list_id FROM movies WHERE id = ? LIMIT 1',
        [movieId]
      );
      if (rows[0]) primaryListId = Number(rows[0].list_id);
    } else {
      const raw = mem.movies.find((m) => m.id === movieId);
      if (raw) primaryListId = raw.listId;
    }
    const lists = await getVisibleLists(userId);
    const list = lists.find((l) => l.id === primaryListId);
    if (!list || list.ownerId !== userId) return false;
  }

  if (activeDriver === 'mysql' && pool) {
    const [res] = await pool.execute<mysql.ResultSetHeader>('DELETE FROM movies WHERE id = ?', [movieId]);
    return res.affectedRows > 0;
  }
  mem.movies = mem.movies.filter((m) => m.id !== movieId);
  mem.movieListMemberships = mem.movieListMemberships.filter((mlm) => mlm.movieId !== movieId);
  mem.reviews = mem.reviews.filter((r) => r.movieId !== movieId);
  mem.movieWatchedStates = mem.movieWatchedStates.filter((w) => w.movieId !== movieId);
  return true;
}

export type UpdateOwnedListsResult =
  | { status: 'ok'; movie: Movie }
  | { status: 'not_found' }
  | { status: 'forbidden_list' }
  | { status: 'empty_result' };

export async function updateMovieOwnedLists(
  userId: number,
  movieId: number,
  requestedOwnedListIds: number[]
): Promise<UpdateOwnedListsResult> {
  const existing = await getMovieByIdForUser(userId, movieId);
  if (!existing) return { status: 'not_found' };

  const visibleLists = await getVisibleLists(userId);
  const ownedSet = new Set(visibleLists.filter((l) => l.ownerId === userId).map((l) => l.id));

  const cleanRequested = Array.from(
    new Set(
      requestedOwnedListIds
        .map((n) => Number(n))
        .filter((n) => Number.isInteger(n) && n > 0)
    )
  ).slice(0, 50);

  if (cleanRequested.some((lid) => !ownedSet.has(lid))) {
    return { status: 'forbidden_list' };
  }

  let allCurrentListIds: number[] = [];
  let rawPrimaryListId = existing.listId;
  if (activeDriver === 'mysql' && pool) {
    const [mRows] = await pool.execute<mysql.RowDataPacket[]>(
      'SELECT list_id FROM movies WHERE id = ? LIMIT 1',
      [movieId]
    );
    if (!mRows[0]) return { status: 'not_found' };
    rawPrimaryListId = Number(mRows[0].list_id);
    const [mlmRows] = await pool.execute<mysql.RowDataPacket[]>(
      'SELECT list_id FROM movie_list_memberships WHERE movie_id = ?',
      [movieId]
    );
    allCurrentListIds = mlmRows.map((r) => Number(r.list_id));
  } else {
    const memMovie = mem.movies.find((x) => x.id === movieId);
    if (!memMovie) return { status: 'not_found' };
    rawPrimaryListId = memMovie.listId;
    allCurrentListIds = mem.movieListMemberships
      .filter((mlm) => mlm.movieId === movieId)
      .map((mlm) => mlm.listId);
  }
  if (allCurrentListIds.length === 0) allCurrentListIds = [rawPrimaryListId];

  // Strictly preserve all memberships not owned by this user (including other users' private/shared lists)
  const preservedListIds = allCurrentListIds.filter((lid) => !ownedSet.has(lid));
  const finalListIds = Array.from(new Set([...preservedListIds, ...cleanRequested]));

  if (finalListIds.length === 0) {
    return { status: 'empty_result' };
  }

  const nextPrimaryListId = finalListIds.includes(rawPrimaryListId)
    ? rawPrimaryListId
    : finalListIds[0];

  if (activeDriver === 'mysql' && pool) {
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      if (nextPrimaryListId !== rawPrimaryListId) {
        await conn.execute('UPDATE movies SET list_id = ? WHERE id = ?', [nextPrimaryListId, movieId]);
      }
      await conn.execute('DELETE FROM movie_list_memberships WHERE movie_id = ?', [movieId]);
      for (const lid of finalListIds) {
        await conn.execute(
          'INSERT IGNORE INTO movie_list_memberships (movie_id, list_id) VALUES (?, ?)',
          [movieId, lid]
        );
      }
      await conn.commit();
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  } else {
    const m = mem.movies.find((x) => x.id === movieId);
    if (m) m.listId = nextPrimaryListId;
    mem.movieListMemberships = mem.movieListMemberships.filter((mlm) => mlm.movieId !== movieId);
    for (const lid of finalListIds) {
      mem.movieListMemberships.push({ movieId, listId: lid });
    }
  }

  const updated = await getMovieByIdForUser(userId, movieId);
  if (!updated) return { status: 'not_found' };
  return { status: 'ok', movie: updated };
}

export async function addMoviesToOwnedList(
  userId: number,
  movieIds: number[],
  targetListId: number
): Promise<{ added: number; alreadyPresent: number; failed: number } | null> {
  const visibleLists = await getVisibleLists(userId);
  const ownsTarget = visibleLists.some((l) => l.id === targetListId && l.ownerId === userId);
  if (!ownsTarget) return null;

  const visibleMovies = await getVisibleMovies(userId);
  const visibleMovieMap = new Map(visibleMovies.map((m) => [m.id, m]));

  let added = 0;
  let alreadyPresent = 0;
  let failed = 0;

  if (activeDriver === 'mysql' && pool) {
    for (const movieId of movieIds) {
      const m = visibleMovieMap.get(movieId);
      if (!m) {
        failed++;
        continue;
      }
      if (m.listIds.includes(targetListId)) {
        alreadyPresent++;
        continue;
      }
      await pool.execute(
        'INSERT IGNORE INTO movie_list_memberships (movie_id, list_id) VALUES (?, ?)',
        [movieId, targetListId]
      );
      added++;
    }
  } else {
    for (const movieId of movieIds) {
      const m = visibleMovieMap.get(movieId);
      if (!m) {
        failed++;
        continue;
      }
      const exists = mem.movieListMemberships.some(
        (mlm) => mlm.movieId === movieId && mlm.listId === targetListId
      );
      if (exists) {
        alreadyPresent++;
      } else {
        mem.movieListMemberships.push({ movieId, listId: targetListId });
        added++;
      }
    }
  }

  return { added, alreadyPresent, failed };
}

// ---------- REVIEWS ----------
export async function getMovieReviews(movieId: number): Promise<MovieReview[]> {
  await ensureDbReady();
  const users = await getAllUsers();
  const userMap = new Map(users.map((u) => [u.id, u]));

  if (activeDriver === 'mysql' && pool) {
    const [rows] = await pool.execute<mysql.RowDataPacket[]>(
      'SELECT id, movie_id, user_id, rating, comment, created_at, updated_at FROM movie_reviews WHERE movie_id = ? ORDER BY updated_at DESC',
      [movieId]
    );
    return rows.map((r) => ({
      id: Number(r.id),
      movieId: Number(r.movie_id),
      userId: Number(r.user_id),
      userName: userMap.get(Number(r.user_id))?.name || 'Member',
      rating: Number(r.rating),
      comment: String(r.comment || ''),
      createdAt: new Date(r.created_at).toISOString(),
      updatedAt: new Date(r.updated_at).toISOString(),
    }));
  }

  return mem.reviews
    .filter((r) => r.movieId === movieId)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .map((r) => ({ ...r, userName: userMap.get(r.userId)?.name || r.userName }));
}

export async function upsertReview(
  movieId: number,
  userId: number,
  userName: string,
  rating: number,
  comment: string
): Promise<MovieReview> {
  await ensureDbReady();
  const clamped = Math.max(1, Math.min(5, Math.round(rating)));
  const cleanComment = comment.trim();

  if (activeDriver === 'mysql' && pool) {
    await pool.execute(
      `INSERT INTO movie_reviews (movie_id, user_id, rating, comment)
       VALUES (?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE rating = VALUES(rating), comment = VALUES(comment), updated_at = CURRENT_TIMESTAMP`,
      [movieId, userId, clamped, cleanComment]
    );
    const revs = await getMovieReviews(movieId);
    return revs.find((r) => r.userId === userId)!;
  }

  const existing = mem.reviews.find((r) => r.movieId === movieId && r.userId === userId);
  if (existing) {
    existing.rating = clamped;
    existing.comment = cleanComment;
    existing.updatedAt = nowIso();
    return { ...existing };
  }
  const rev: MovieReview = {
    id: nextId('reviews'),
    movieId,
    userId,
    userName,
    rating: clamped,
    comment: cleanComment,
    createdAt: nowIso(),
    updatedAt: nowIso(),
  };
  mem.reviews.push(rev);
  return { ...rev };
}

export async function deleteReview(reviewId: number, userId: number, isAdmin: boolean): Promise<boolean> {
  await ensureDbReady();
  if (activeDriver === 'mysql' && pool) {
    const [res] = isAdmin
      ? await pool.execute<mysql.ResultSetHeader>('DELETE FROM movie_reviews WHERE id = ?', [reviewId])
      : await pool.execute<mysql.ResultSetHeader>(
          'DELETE FROM movie_reviews WHERE id = ? AND user_id = ?',
          [reviewId, userId]
        );
    return res.affectedRows > 0;
  }
  const before = mem.reviews.length;
  mem.reviews = mem.reviews.filter((r) => !(r.id === reviewId && (isAdmin || r.userId === userId)));
  return mem.reviews.length < before;
}

// ---------- RECOMMENDATIONS ----------
export async function getRecommendationsForUser(userId: number): Promise<{
  incoming: Recommendation[];
  sent: Recommendation[];
}> {
  await ensureDbReady();
  const users = await getAllUsers();
  const userMap = new Map(users.map((u) => [u.id, u]));
  const platforms = await getAllPlatforms();
  const platformMap = new Map(platforms.map((p) => [p.id, p]));

  const decorate = (r: {
    id: number;
    fromUserId: number;
    toUserId: number;
    movieId: number | null;
    title: string;
    year: number | null;
    posterUrl: string;
    imdbId: string;
    imdbUrl: string;
    platformId: number | null;
    platformUrl: string;
    message: string;
    status: 'pending' | 'added' | 'dismissed';
    createdAt: string;
  }): Recommendation => ({
    ...r,
    fromUserName: userMap.get(r.fromUserId)?.name || 'Member',
    toUserName: userMap.get(r.toUserId)?.name || 'Member',
    platformName: r.platformId ? platformMap.get(r.platformId)?.name || '' : '',
  });

  if (activeDriver === 'mysql' && pool) {
    const [rows] = await pool.execute<mysql.RowDataPacket[]>(
      `SELECT id, from_user_id, to_user_id, movie_id, title, year, poster_url, imdb_id, imdb_url,
              platform_id, platform_url, message, status, created_at
       FROM recommendations
       WHERE to_user_id = ? OR from_user_id = ?
       ORDER BY created_at DESC`,
      [userId, userId]
    );
    const items = rows.map((r) =>
      decorate({
        id: Number(r.id),
        fromUserId: Number(r.from_user_id),
        toUserId: Number(r.to_user_id),
        movieId: r.movie_id !== null && r.movie_id !== undefined ? Number(r.movie_id) : null,
        title: String(r.title),
        year: r.year !== null ? Number(r.year) : null,
        posterUrl: String(r.poster_url || ''),
        imdbId: String(r.imdb_id || ''),
        imdbUrl: String(r.imdb_url || ''),
        platformId: r.platform_id !== null ? Number(r.platform_id) : null,
        platformUrl: String(r.platform_url || ''),
        message: String(r.message || ''),
        status: r.status as 'pending' | 'added' | 'dismissed',
        createdAt: new Date(r.created_at).toISOString(),
      })
    );
    return {
      incoming: items.filter((i) => i.toUserId === userId),
      sent: items.filter((i) => i.fromUserId === userId),
    };
  }

  const incoming = mem.recommendations
    .filter((r) => r.toUserId === userId)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .map(decorate);
  const sent = mem.recommendations
    .filter((r) => r.fromUserId === userId)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .map(decorate);
  return { incoming, sent };
}

export async function getRecommendationById(recId: number): Promise<Recommendation | null> {
  await ensureDbReady();
  const [users, platforms] = await Promise.all([getAllUsers(), getAllPlatforms()]);
  const userMap = new Map(users.map((u) => [u.id, u]));
  const platformMap = new Map(platforms.map((p) => [p.id, p]));

  const decorate = (r: {
    id: number;
    fromUserId: number;
    toUserId: number;
    movieId: number | null;
    title: string;
    year: number | null;
    posterUrl: string;
    imdbId: string;
    imdbUrl: string;
    platformId: number | null;
    platformUrl: string;
    message: string;
    status: 'pending' | 'added' | 'dismissed';
    createdAt: string;
  }): Recommendation => ({
    ...r,
    fromUserName: userMap.get(r.fromUserId)?.name || 'Member',
    toUserName: userMap.get(r.toUserId)?.name || 'Member',
    platformName: r.platformId ? platformMap.get(r.platformId)?.name || '' : '',
  });

  if (activeDriver === 'mysql' && pool) {
    const [rows] = await pool.execute<mysql.RowDataPacket[]>(
      `SELECT id, from_user_id, to_user_id, movie_id, title, year, poster_url, imdb_id, imdb_url,
              platform_id, platform_url, message, status, created_at
       FROM recommendations
       WHERE id = ?
       LIMIT 1`,
      [recId]
    );
    if (rows.length === 0) return null;
    const r = rows[0];
    return decorate({
      id: Number(r.id),
      fromUserId: Number(r.from_user_id),
      toUserId: Number(r.to_user_id),
      movieId: r.movie_id !== null && r.movie_id !== undefined ? Number(r.movie_id) : null,
      title: String(r.title),
      year: r.year !== null ? Number(r.year) : null,
      posterUrl: String(r.poster_url || ''),
      imdbId: String(r.imdb_id || ''),
      imdbUrl: String(r.imdb_url || ''),
      platformId: r.platform_id !== null ? Number(r.platform_id) : null,
      platformUrl: String(r.platform_url || ''),
      message: String(r.message || ''),
      status: r.status as 'pending' | 'added' | 'dismissed',
      createdAt: new Date(r.created_at).toISOString(),
    });
  }

  const found = mem.recommendations.find((r) => r.id === recId);
  return found ? decorate(found) : null;
}

export async function createRecommendation(
  fromUserId: number,
  input: {
    toUserId: number;
    movieId?: number | null;
    title: string;
    year?: number | null;
    posterUrl?: string;
    imdbId?: string;
    imdbUrl?: string;
    platformId?: number | null;
    platformUrl?: string;
    message?: string;
  }
): Promise<Recommendation> {
  await ensureDbReady();
  let recId: number;
  const movieId = input.movieId && input.movieId > 0 ? input.movieId : null;
  if (activeDriver === 'mysql' && pool) {
    const [result] = await pool.execute<mysql.ResultSetHeader>(
      `INSERT INTO recommendations (
        from_user_id, to_user_id, movie_id, title, year, poster_url, imdb_id, imdb_url,
        platform_id, platform_url, message, status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')`,
      [
        fromUserId,
        input.toUserId,
        movieId,
        input.title.trim(),
        input.year ?? null,
        (input.posterUrl || '').trim(),
        (input.imdbId || '').trim(),
        (input.imdbUrl || '').trim(),
        input.platformId ?? null,
        (input.platformUrl || '').trim(),
        (input.message || '').trim(),
      ]
    );
    recId = result.insertId;
  } else {
    recId = nextId('recommendations');
    mem.recommendations.push({
      id: recId,
      fromUserId,
      toUserId: input.toUserId,
      movieId,
      title: input.title.trim(),
      year: input.year ?? null,
      posterUrl: (input.posterUrl || '').trim(),
      imdbId: (input.imdbId || '').trim(),
      imdbUrl: (input.imdbUrl || '').trim(),
      platformId: input.platformId ?? null,
      platformUrl: (input.platformUrl || '').trim(),
      message: (input.message || '').trim(),
      status: 'pending',
      createdAt: nowIso(),
    });
  }
  const { sent } = await getRecommendationsForUser(fromUserId);
  return sent.find((r) => r.id === recId)!;
}

export async function updateRecommendationStatus(
  recId: number,
  userId: number,
  status: 'added' | 'dismissed'
): Promise<boolean> {
  await ensureDbReady();
  if (activeDriver === 'mysql' && pool) {
    const [res] = await pool.execute<mysql.ResultSetHeader>(
      'UPDATE recommendations SET status = ? WHERE id = ? AND to_user_id = ?',
      [status, recId, userId]
    );
    return res.affectedRows > 0;
  }
  const r = mem.recommendations.find((x) => x.id === recId && x.toUserId === userId);
  if (!r) return false;
  r.status = status;
  return true;
}

export async function deleteRecommendation(recId: number, userId: number, isAdmin: boolean): Promise<boolean> {
  await ensureDbReady();
  if (activeDriver === 'mysql' && pool) {
    const [res] = isAdmin
      ? await pool.execute<mysql.ResultSetHeader>('DELETE FROM recommendations WHERE id = ?', [recId])
      : await pool.execute<mysql.ResultSetHeader>(
          'DELETE FROM recommendations WHERE id = ? AND (from_user_id = ? OR to_user_id = ?)',
          [recId, userId, userId]
        );
    return res.affectedRows > 0;
  }
  const before = mem.recommendations.length;
  mem.recommendations = mem.recommendations.filter(
    (r) => !(r.id === recId && (isAdmin || r.fromUserId === userId || r.toUserId === userId))
  );
  return mem.recommendations.length < before;
}

// ---------- APP SETTINGS ----------
export async function getAppSetting(key: string): Promise<string | null> {
  await ensureDbReady();
  if (activeDriver === 'mysql' && pool) {
    const [rows] = await pool.execute<mysql.RowDataPacket[]>(
      'SELECT setting_value FROM app_settings WHERE setting_key = ? LIMIT 1',
      [key]
    );
    if (rows.length === 0) return null;
    return String(rows[0].setting_value ?? '');
  }
  return Object.prototype.hasOwnProperty.call(mem.settings, key) ? mem.settings[key] : null;
}

export async function setAppSetting(key: string, value: string): Promise<void> {
  await ensureDbReady();
  if (activeDriver === 'mysql' && pool) {
    await pool.execute(
      `INSERT INTO app_settings (setting_key, setting_value)
       VALUES (?, ?)
       ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)`,
      [key, value]
    );
    return;
  }
  mem.settings[key] = value;
}

export async function deleteAppSetting(key: string): Promise<void> {
  await ensureDbReady();
  if (activeDriver === 'mysql' && pool) {
    await pool.execute('DELETE FROM app_settings WHERE setting_key = ?', [key]);
    return;
  }
  delete mem.settings[key];
}

