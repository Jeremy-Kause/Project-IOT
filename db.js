const mysql = require('mysql2/promise');

const pool = mysql.createPool({
  host: process.env.DB_HOST || '127.0.0.1',
  port: Number(process.env.DB_PORT) || 3306,
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME || 'iot_getaran',
  waitForConnections: true,
  connectionLimit: 10,
  timezone: '+07:00',
});

// Pastikan 3 tabel tersedia
async function initDB() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS pengguna (
      id           INT AUTO_INCREMENT PRIMARY KEY,
      username     VARCHAR(64) NOT NULL UNIQUE,
      password     VARCHAR(100) NOT NULL,
      dibuat_pada  TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS sesi_rekaman (
      id             INT AUTO_INCREMENT PRIMARY KEY,
      nama_rekaman   VARCHAR(50) NULL DEFAULT NULL,
      waktu_mulai    TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      waktu_selesai  TIMESTAMP NULL DEFAULT NULL,
      status_sesi    ENUM('AKTIF', 'SELESAI') NOT NULL DEFAULT 'AKTIF',
      INDEX idx_waktu_mulai (waktu_mulai)
    ) ENGINE=InnoDB
  `);

  await pool.query(`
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
  const [res] = await pool.query(
    'INSERT INTO pengguna (username, password) VALUES (?, ?)',
    [username, password]
  );
  return { id: res.insertId, username };
}

async function loginPengguna(username, password) {
  const [rows] = await pool.query(
    'SELECT id, username FROM pengguna WHERE username = ? AND password = ? LIMIT 1',
    [username, password]
  );
  return rows[0] || null;
}

// ===================== SESI REKAMAN =====================
async function mulaiSesi() {
  await pool.query(
    "UPDATE sesi_rekaman SET waktu_selesai = NOW(), status_sesi = 'SELESAI' WHERE status_sesi = 'AKTIF'"
  );

  const [res] = await pool.query(
    "INSERT INTO sesi_rekaman (status_sesi) VALUES ('AKTIF')"
  );
  const id = res.insertId;
  const nama = `Rekaman ${id}`;
  await pool.query('UPDATE sesi_rekaman SET nama_rekaman = ? WHERE id = ?', [nama, id]);

  const [rows] = await pool.query(
    'SELECT id, nama_rekaman, waktu_mulai, waktu_selesai, status_sesi FROM sesi_rekaman WHERE id = ?',
    [id]
  );
  return rows[0];
}

async function tutupSesi(sesiId = null) {
  if (sesiId) {
    await pool.query(
      "UPDATE sesi_rekaman SET waktu_selesai = NOW(), status_sesi = 'SELESAI' WHERE id = ?",
      [sesiId]
    );
    const [rows] = await pool.query(
      'SELECT id, nama_rekaman, waktu_mulai, waktu_selesai, status_sesi FROM sesi_rekaman WHERE id = ?',
      [sesiId]
    );
    return rows[0] || null;
  }

  await pool.query(
    "UPDATE sesi_rekaman SET waktu_selesai = NOW(), status_sesi = 'SELESAI' WHERE status_sesi = 'AKTIF'"
  );
  return null;
}

async function ambilSesiAktif() {
  const [rows] = await pool.query(
    "SELECT id, nama_rekaman, waktu_mulai, waktu_selesai, status_sesi FROM sesi_rekaman WHERE status_sesi = 'AKTIF' ORDER BY id DESC LIMIT 1"
  );
  return rows[0] || null;
}

// ===================== DATA GETARAN =====================
async function simpanGetaran(sesiId, d) {
  const [res] = await pool.query(
    'INSERT INTO getaran (sesi_id, gx, gy, gz, rms, norm, status) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [sesiId, d.gx, d.gy, d.gz, d.rms, d.norm, d.status]
  );
  const [rows] = await pool.query(
    'SELECT id, sesi_id, waktu, rms, status FROM getaran WHERE id = ?',
    [res.insertId]
  );
  return rows[0];
}

async function daftarSesi() {
  const [rows] = await pool.query(
    `SELECT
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
     LIMIT 100`
  );
  return rows.map((r) => ({ ...r, total_data: Number(r.total_data || 0) }));
}

async function detailSesi(sesiId) {
  const [sesiRows] = await pool.query(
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

  const [dataRows] = await pool.query(
    'SELECT id, waktu, rms, status FROM getaran WHERE sesi_id = ? ORDER BY waktu ASC, id ASC',
    [sesiId]
  );

  return { sesi: sesiRows[0], data: dataRows };
}

async function ambilDataTerbaruSesi(sesiId, limit = 60) {
  const [rows] = await pool.query(
    'SELECT id, sesi_id, waktu, rms, status FROM getaran WHERE sesi_id = ? ORDER BY id DESC LIMIT ?',
    [sesiId, limit]
  );
  return rows.reverse();
}

module.exports = {
  initDB,
  registerPengguna,
  loginPengguna,
  mulaiSesi,
  tutupSesi,
  ambilSesiAktif,
  simpanGetaran,
  daftarSesi,
  detailSesi,
  ambilDataTerbaruSesi,
};
