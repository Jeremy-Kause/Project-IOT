const rawDatabaseUrl = (process.env.DATABASE_URL || '').trim();
const isPostgres = Boolean(rawDatabaseUrl);

let pgPool = null;
let mysqlPool = null;

function buildPgPoolConfig(rawUrl) {
  const isLocal = rawUrl.includes('localhost') || rawUrl.includes('127.0.0.1');
  let connectionString = rawUrl;
  let ssl = isLocal ? false : undefined;

  if (!isLocal) {
    try {
      const parsed = new URL(rawUrl);
      const sslmode = parsed.searchParams.get('sslmode');
      if (!sslmode) {
        ssl = { rejectUnauthorized: false };
      } else if (sslmode === 'require' && !parsed.searchParams.has('uselibpqcompat')) {
        // Hindari deprecation warning pg v8.x dengan verifikasi sertifikat TLS penuh (didukung Neon)
        parsed.searchParams.set('sslmode', 'verify-full');
        connectionString = parsed.toString();
      }
    } catch {
      ssl = { rejectUnauthorized: false };
    }
  }

  return {
    connectionString,
    ...(ssl !== undefined ? { ssl } : {}),
    max: 5,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 15000,
  };
}

if (isPostgres) {
  const { Pool } = require('pg');
  pgPool = new Pool(buildPgPoolConfig(rawDatabaseUrl));
  // Neon mematikan koneksi idle setelah ~5 menit; wajib tangani agar server tidak crash
  pgPool.on('error', (err) => {
    console.error('[DB] Koneksi idle PostgreSQL terputus:', err.message);
  });
} else {
  const mysql = require('mysql2/promise');
  mysqlPool = mysql.createPool({
    host: process.env.DB_HOST || '127.0.0.1',
    port: Number(process.env.DB_PORT) || 3306,
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_NAME || 'iot_getaran',
    waitForConnections: true,
    connectionLimit: 10,
    timezone: '+07:00',
  });
}

async function initDB() {
  if (isPostgres) {
    await pgPool.query(`
      CREATE TABLE IF NOT EXISTS pengguna (
        id           BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        username     TEXT NOT NULL UNIQUE,
        password     TEXT NOT NULL,
        dibuat_pada  TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);

    await pgPool.query(`
      CREATE TABLE IF NOT EXISTS sesi_rekaman (
        id             BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        nama_rekaman   TEXT,
        waktu_mulai    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        waktu_selesai  TIMESTAMPTZ,
        status_sesi    TEXT NOT NULL DEFAULT 'AKTIF' CHECK (status_sesi IN ('AKTIF', 'SELESAI'))
      );
    `);

    await pgPool.query(`
      CREATE INDEX IF NOT EXISTS idx_sesi_waktu_mulai
        ON sesi_rekaman (waktu_mulai DESC);
    `);

    await pgPool.query(`
      CREATE TABLE IF NOT EXISTS getaran (
        id        BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        sesi_id   BIGINT NOT NULL REFERENCES sesi_rekaman(id) ON DELETE CASCADE,
        waktu     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        gx        DOUBLE PRECISION NOT NULL,
        gy        DOUBLE PRECISION NOT NULL,
        gz        DOUBLE PRECISION NOT NULL,
        rms       DOUBLE PRECISION NOT NULL,
        norm      DOUBLE PRECISION NOT NULL,
        status    TEXT NOT NULL CHECK (status IN ('RINGAN', 'SEDANG', 'BERAT'))
      );
    `);

    await pgPool.query(`
      CREATE INDEX IF NOT EXISTS idx_getaran_sesi_waktu
        ON getaran (sesi_id, waktu ASC);
    `);
    return;
  }

  await mysqlPool.query(`
    CREATE TABLE IF NOT EXISTS pengguna (
      id           INT AUTO_INCREMENT PRIMARY KEY,
      username     VARCHAR(64) NOT NULL UNIQUE,
      password     VARCHAR(100) NOT NULL,
      dibuat_pada  TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB
  `);

  await mysqlPool.query(`
    CREATE TABLE IF NOT EXISTS sesi_rekaman (
      id             INT AUTO_INCREMENT PRIMARY KEY,
      nama_rekaman   VARCHAR(50) NULL DEFAULT NULL,
      waktu_mulai    TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      waktu_selesai  TIMESTAMP NULL DEFAULT NULL,
      status_sesi    ENUM('AKTIF', 'SELESAI') NOT NULL DEFAULT 'AKTIF',
      INDEX idx_waktu_mulai (waktu_mulai)
    ) ENGINE=InnoDB
  `);

  await mysqlPool.query(`
    CREATE TABLE IF NOT EXISTS getaran (
      id        INT AUTO_INCREMENT PRIMARY KEY,
      sesi_id   INT NOT NULL,
      waktu     TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      gx        FLOAT NOT NULL,
      gy        FLOAT NOT NULL,
      gz        FLOAT NOT NULL,
      rms       FLOAT NOT NULL,
      norm      FLOAT NOT NULL,
      status    ENUM('RINGAN', 'SEDANG', 'BERAT') NOT NULL,
      INDEX idx_sesi_waktu (sesi_id, waktu),
      INDEX idx_waktu (waktu),
      CONSTRAINT fk_getaran_sesi
        FOREIGN KEY (sesi_id) REFERENCES sesi_rekaman(id)
        ON DELETE CASCADE
    ) ENGINE=InnoDB
  `);
}

// ===================== AUTH SEDERHANA =====================
async function registerPengguna(username, password) {
  if (isPostgres) {
    const res = await pgPool.query(
      'INSERT INTO pengguna (username, password) VALUES ($1, $2) RETURNING id, username',
      [username, password]
    );
    return res.rows[0];
  }
  const [res] = await mysqlPool.query(
    'INSERT INTO pengguna (username, password) VALUES (?, ?)',
    [username, password]
  );
  return { id: res.insertId, username };
}

async function loginPengguna(username, password) {
  if (isPostgres) {
    const res = await pgPool.query(
      'SELECT id, username FROM pengguna WHERE username = $1 AND password = $2 LIMIT 1',
      [username, password]
    );
    return res.rows[0] || null;
  }
  const [rows] = await mysqlPool.query(
    'SELECT id, username FROM pengguna WHERE username = ? AND password = ? LIMIT 1',
    [username, password]
  );
  return rows[0] || null;
}

// ===================== SESI REKAMAN =====================
async function mulaiSesi() {
  if (isPostgres) {
    await pgPool.query(
      "UPDATE sesi_rekaman SET waktu_selesai = NOW(), status_sesi = 'SELESAI' WHERE status_sesi = 'AKTIF'"
    );
    const ins = await pgPool.query(
      "INSERT INTO sesi_rekaman (status_sesi) VALUES ('AKTIF') RETURNING id, waktu_mulai, waktu_selesai, status_sesi"
    );
    const sesi = ins.rows[0];
    const nama = `Rekaman ${sesi.id}`;
    await pgPool.query('UPDATE sesi_rekaman SET nama_rekaman = $1 WHERE id = $2', [nama, sesi.id]);
    return { ...sesi, nama_rekaman: nama };
  }

  await mysqlPool.query(
    "UPDATE sesi_rekaman SET waktu_selesai = NOW(), status_sesi = 'SELESAI' WHERE status_sesi = 'AKTIF'"
  );
  const [res] = await mysqlPool.query("INSERT INTO sesi_rekaman (status_sesi) VALUES ('AKTIF')");
  const id = res.insertId;
  const nama = `Rekaman ${id}`;
  await mysqlPool.query('UPDATE sesi_rekaman SET nama_rekaman = ? WHERE id = ?', [nama, id]);
  const [rows] = await mysqlPool.query(
    'SELECT id, nama_rekaman, waktu_mulai, waktu_selesai, status_sesi FROM sesi_rekaman WHERE id = ?',
    [id]
  );
  return rows[0];
}

async function tutupSesi(sesiId = null) {
  if (isPostgres) {
    if (sesiId) {
      const res = await pgPool.query(
        "UPDATE sesi_rekaman SET waktu_selesai = NOW(), status_sesi = 'SELESAI' WHERE id = $1 RETURNING id, nama_rekaman, waktu_mulai, waktu_selesai, status_sesi",
        [sesiId]
      );
      return res.rows[0] || null;
    }
    await pgPool.query(
      "UPDATE sesi_rekaman SET waktu_selesai = NOW(), status_sesi = 'SELESAI' WHERE status_sesi = 'AKTIF'"
    );
    return null;
  }

  if (sesiId) {
    await mysqlPool.query(
      "UPDATE sesi_rekaman SET waktu_selesai = NOW(), status_sesi = 'SELESAI' WHERE id = ?",
      [sesiId]
    );
    const [rows] = await mysqlPool.query(
      'SELECT id, nama_rekaman, waktu_mulai, waktu_selesai, status_sesi FROM sesi_rekaman WHERE id = ?',
      [sesiId]
    );
    return rows[0] || null;
  }
  await mysqlPool.query(
    "UPDATE sesi_rekaman SET waktu_selesai = NOW(), status_sesi = 'SELESAI' WHERE status_sesi = 'AKTIF'"
  );
  return null;
}

async function ambilSesiAktif() {
  if (isPostgres) {
    const res = await pgPool.query(
      "SELECT id, nama_rekaman, waktu_mulai, waktu_selesai, status_sesi FROM sesi_rekaman WHERE status_sesi = 'AKTIF' ORDER BY id DESC LIMIT 1"
    );
    return res.rows[0] || null;
  }
  const [rows] = await mysqlPool.query(
    "SELECT id, nama_rekaman, waktu_mulai, waktu_selesai, status_sesi FROM sesi_rekaman WHERE status_sesi = 'AKTIF' ORDER BY id DESC LIMIT 1"
  );
  return rows[0] || null;
}

// ===================== DATA GETARAN =====================
async function simpanGetaran(sesiId, d) {
  if (isPostgres) {
    const res = await pgPool.query(
      `INSERT INTO getaran (sesi_id, gx, gy, gz, rms, norm, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING id, sesi_id, waktu, rms, status`,
      [sesiId, d.gx, d.gy, d.gz, d.rms, d.norm, d.status]
    );
    return res.rows[0];
  }
  const [res] = await mysqlPool.query(
    'INSERT INTO getaran (sesi_id, gx, gy, gz, rms, norm, status) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [sesiId, d.gx, d.gy, d.gz, d.rms, d.norm, d.status]
  );
  const [rows] = await mysqlPool.query(
    'SELECT id, sesi_id, waktu, rms, status FROM getaran WHERE id = ?',
    [res.insertId]
  );
  return rows[0];
}

async function daftarSesi() {
  if (isPostgres) {
    const res = await pgPool.query(`
      SELECT
        s.id,
        COALESCE(s.nama_rekaman, 'Rekaman ' || s.id) AS nama_rekaman,
        s.waktu_mulai,
        s.waktu_selesai,
        s.status_sesi,
        COUNT(g.id)::int AS total_data
      FROM sesi_rekaman s
      LEFT JOIN getaran g ON g.sesi_id = s.id
      GROUP BY s.id
      ORDER BY s.waktu_mulai DESC
      LIMIT 100
    `);
    return res.rows;
  }

  const [rows] = await mysqlPool.query(`
    SELECT
      s.id,
      COALESCE(s.nama_rekaman, CONCAT('Rekaman ', s.id)) AS nama_rekaman,
      s.waktu_mulai,
      s.waktu_selesai,
      s.status_sesi,
      COUNT(g.id) AS total_data
    FROM sesi_rekaman s
    LEFT JOIN getaran g ON g.sesi_id = s.id
    GROUP BY s.id
    ORDER BY s.waktu_mulai DESC
    LIMIT 100
  `);
  return rows.map((r) => ({ ...r, total_data: Number(r.total_data || 0) }));
}

async function detailSesi(sesiId) {
  if (isPostgres) {
    const sesiRes = await pgPool.query(
      `SELECT
         id,
         COALESCE(nama_rekaman, 'Rekaman ' || id) AS nama_rekaman,
         waktu_mulai,
         waktu_selesai,
         status_sesi
       FROM sesi_rekaman
       WHERE id = $1`,
      [sesiId]
    );
    if (sesiRes.rows.length === 0) return null;

    const dataRes = await pgPool.query(
      'SELECT id, waktu, rms, norm, status FROM getaran WHERE sesi_id = $1 ORDER BY waktu ASC, id ASC',
      [sesiId]
    );
    return { sesi: sesiRes.rows[0], data: dataRes.rows };
  }

  const [sesiRows] = await mysqlPool.query(
    `SELECT
       id,
       COALESCE(nama_rekaman, CONCAT('Rekaman ', id)) AS nama_rekaman,
       waktu_mulai,
       waktu_selesai,
       status_sesi
     FROM sesi_rekaman
     WHERE id = ?`,
    [sesiId]
  );
  if (sesiRows.length === 0) return null;

  const [dataRows] = await mysqlPool.query(
    'SELECT id, waktu, rms, norm, status FROM getaran WHERE sesi_id = ? ORDER BY waktu ASC, id ASC',
    [sesiId]
  );
  return { sesi: sesiRows[0], data: dataRows };
}

async function ambilDataTerbaruSesi(sesiId, limit = 60) {
  if (isPostgres) {
    const res = await pgPool.query(
      'SELECT id, sesi_id, waktu, rms, status FROM getaran WHERE sesi_id = $1 ORDER BY id DESC LIMIT $2',
      [sesiId, limit]
    );
    return res.rows.reverse();
  }
  const [rows] = await mysqlPool.query(
    'SELECT id, sesi_id, waktu, rms, status FROM getaran WHERE sesi_id = ? ORDER BY id DESC LIMIT ?',
    [sesiId, limit]
  );
  return rows.reverse();
}

async function ubahNamaSesi(sesiId, namaBaru) {
  if (isPostgres) {
    const res = await pgPool.query(
      'UPDATE sesi_rekaman SET nama_rekaman = $1 WHERE id = $2 RETURNING id, nama_rekaman',
      [namaBaru, sesiId]
    );
    return res.rows[0] || null;
  }
  const [res] = await mysqlPool.query(
    'UPDATE sesi_rekaman SET nama_rekaman = ? WHERE id = ?',
    [namaBaru, sesiId]
  );
  if (res.affectedRows === 0) return null;
  return { id: sesiId, nama_rekaman: namaBaru };
}

async function hapusSesi(sesiId) {
  if (isPostgres) {
    const res = await pgPool.query('DELETE FROM sesi_rekaman WHERE id = $1', [sesiId]);
    return res.rowCount > 0;
  }
  const [res] = await mysqlPool.query('DELETE FROM sesi_rekaman WHERE id = ?', [sesiId]);
  return res.affectedRows > 0;
}

async function closeDB() {
  if (pgPool) await pgPool.end();
  if (mysqlPool) await mysqlPool.end();
}

module.exports = {
  dbType: isPostgres ? 'PostgreSQL' : 'MySQL',
  initDB,
  closeDB,
  registerPengguna,
  loginPengguna,
  mulaiSesi,
  tutupSesi,
  ambilSesiAktif,
  simpanGetaran,
  daftarSesi,
  detailSesi,
  ambilDataTerbaruSesi,
  ubahNamaSesi,
  hapusSesi,
};
