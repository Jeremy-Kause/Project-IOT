require('dotenv').config();
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const express = require('express');
const mqtt = require('mqtt');
const db = require('./db');

const PORT = Number(process.env.PORT) || 3001;
const IS_PROD = process.env.NODE_ENV === 'production';
const DISABLE_REGISTER = process.env.DISABLE_REGISTER === 'true';
const MQTT_BROKER = process.env.MQTT_BROKER || 'mqtt://broker.emqx.io:1883';
const TOPIC_GYRO = process.env.TOPIC_GYRO || 'jerdan/iot/gyro';
const TOPIC_CONTROL = process.env.TOPIC_CONTROL || 'jerdan/iot/control';
const SESSION_SECRET =
  (process.env.SESSION_SECRET || '').trim() ||
  crypto
    .createHash('sha256')
    .update((process.env.DATABASE_URL || '').trim() || 'iot-getaran-local-secret')
    .digest('hex');

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});
app.use(express.json({ limit: '16kb' }));
app.use((err, req, res, next) => {
  if (err && err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Format JSON tidak valid' });
  }
  next(err);
});

const reactDist = path.join(__dirname, 'client', 'dist');
if (fs.existsSync(reactDist)) {
  app.use(express.static(reactDist));
}

// ===================== STATE RUNTIME =====================
let dbReady = false;
let mqttConnected = false;
let sesiAktif = null;
let prosesSesiPromise = null;
let sesiGen = 0;
let mqttClient = null;
const sseClients = new Set();

// ===================== HELPER COOKIE & AUTH (STATELESS) =====================
// Menggunakan signed cookie agar user tidak ter-logout saat container Render sleep/restart
function buatTokenSesi(user) {
  const payload = Buffer.from(
    JSON.stringify({
      id: user.id,
      username: user.username,
      exp: Date.now() + 7 * 24 * 60 * 60 * 1000,
    })
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function bacaTokenSesi(token) {
  if (!token || !token.includes('.')) return null;
  const [payload, sig] = token.split('.');
  const expected = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  if (sig.length !== expected.length) return null;
  if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;

  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!data?.username || !data?.exp || Date.now() > data.exp) return null;
    return { id: data.id, username: data.username };
  } catch {
    return null;
  }
}

function ambilUserCookie(req) {
  const header = req.headers.cookie || '';
  for (const part of header.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === 'sid') {
      try {
        return bacaTokenSesi(decodeURIComponent(v.join('=')));
      } catch {
        return null;
      }
    }
  }
  return null;
}

function setCookieLogin(res, user) {
  const token = buatTokenSesi(user);
  const maxAge = 7 * 24 * 60 * 60;
  const attrs = IS_PROD ? 'SameSite=None; Secure' : 'SameSite=Lax';
  res.setHeader(
    'Set-Cookie',
    `sid=${encodeURIComponent(token)}; HttpOnly; Path=/; ${attrs}; Max-Age=${maxAge}`
  );
}

function hapusCookieLogin(res) {
  const attrs = IS_PROD ? 'SameSite=None; Secure' : 'SameSite=Lax';
  res.setHeader('Set-Cookie', `sid=; HttpOnly; Path=/; ${attrs}; Max-Age=0`);
}

function wajibLogin(req, res, next) {
  const user = ambilUserCookie(req);
  if (!user) return res.status(401).json({ error: 'Silakan login terlebih dahulu' });
  req.user = user;
  next();
}

// ===================== HELPER SSE (LIVE) =====================
function kirimSSE(event, payload) {
  const pesan = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const res of sseClients) {
    try {
      res.write(pesan);
    } catch {
      sseClients.delete(res);
    }
  }
}

function broadcastStatus() {
  kirimSSE('status', {
    rekam: Boolean(sesiAktif),
    sesiAktif,
    mqttConnected,
    dbReady,
  });
}

// ===================== VALIDASI & PROSES MQTT =====================
function validasiPayloadGyro(raw) {
  let d;
  try {
    d = JSON.parse(raw);
  } catch {
    return null;
  }
  const angka = ['gx', 'gy', 'gz', 'rms', 'norm'];
  if (!d || !angka.every((k) => Number.isFinite(Number(d[k])))) return null;
  if (!['RINGAN', 'SEDANG', 'BERAT'].includes(d.status)) return null;

  return {
    gx: Number(d.gx),
    gy: Number(d.gy),
    gz: Number(d.gz),
    rms: Number(d.rms),
    norm: Number(d.norm),
    status: d.status,
  };
}

async function tanganiStart() {
  if (!dbReady || sesiAktif) return;
  const gen = sesiGen;
  if (!prosesSesiPromise) {
    prosesSesiPromise = db.mulaiSesi().finally(() => {
      prosesSesiPromise = null;
    });
  }
  const sesiBaru = await prosesSesiPromise;
  if (gen !== sesiGen) return;
  sesiAktif = sesiBaru;
  console.log(`[SESI] Mulai ${sesiAktif.nama_rekaman} (id=${sesiAktif.id})`);
  broadcastStatus();
}

async function tanganiStop() {
  if (!dbReady) return;
  sesiGen += 1;
  let pendingSesi = null;
  if (prosesSesiPromise) {
    try {
      pendingSesi = await prosesSesiPromise;
    } catch {
      // Lanjut tutup sesi aktif di DB jika ada
    }
  }
  const id = sesiAktif ? sesiAktif.id : pendingSesi ? pendingSesi.id : null;
  const ditutup = await db.tutupSesi(id);
  sesiAktif = null;
  if (ditutup) {
    console.log(`[SESI] Selesai ${ditutup.nama_rekaman} (id=${ditutup.id})`);
  }
  broadcastStatus();
}

async function tanganiDataGyro(data) {
  if (!dbReady) return;
  if (!sesiAktif) await tanganiStart();
  if (!sesiAktif) return;

  const tersimpan = await db.simpanGetaran(sesiAktif.id, data);
  kirimSSE('data', tersimpan);
}

function mulaiMQTT() {
  mqttClient = mqtt.connect(MQTT_BROKER, {
    reconnectPeriod: 5000,
    clientId: `web-getaran-${Math.random().toString(16).slice(2, 10)}`,
  });

  mqttClient.on('connect', () => {
    mqttConnected = true;
    console.log(`[MQTT] Terhubung ke ${MQTT_BROKER}`);
    mqttClient.subscribe([TOPIC_GYRO, TOPIC_CONTROL], (err) => {
      if (err) console.error('[MQTT] Gagal subscribe:', err.message);
      else console.log(`[MQTT] Subscribe: ${TOPIC_GYRO}, ${TOPIC_CONTROL}`);
    });
    broadcastStatus();
  });

  mqttClient.on('close', () => {
    mqttConnected = false;
    broadcastStatus();
  });

  mqttClient.on('error', (err) => {
    console.error('[MQTT] Error:', err.message);
  });

  mqttClient.on('message', async (topic, message) => {
    const teks = message.toString().trim();
    try {
      if (topic === TOPIC_CONTROL) {
        if (teks === 'START') await tanganiStart();
        else if (teks === 'STOP') await tanganiStop();
      } else if (topic === TOPIC_GYRO) {
        const data = validasiPayloadGyro(teks);
        if (data) await tanganiDataGyro(data);
      }
    } catch (err) {
      console.error('[MQTT] Gagal memproses pesan:', err.message);
    }
  });
}

// ===================== ROUTES PUBLIC & AUTH =====================
app.get('/health', (req, res) => {
  res.json({ ok: true, db: db.dbType, dbReady, mqttConnected, rekam: Boolean(sesiAktif) });
});

app.get('/api/auth/me', (req, res) => {
  res.json({ user: ambilUserCookie(req) });
});

app.post('/api/auth/register', async (req, res) => {
  if (DISABLE_REGISTER) {
    return res.status(403).json({ error: 'Pendaftaran akun baru sedang dinonaktifkan' });
  }
  if (!dbReady) return res.status(503).json({ error: 'Database belum terhubung' });
  const username = String(req.body?.username || '').trim();
  const password = String(req.body?.password || '').trim();

  if (username.length < 3 || username.length > 64) {
    return res.status(400).json({ error: 'Username (Nama/NIM) harus 3–64 karakter' });
  }
  if (password.length < 3 || password.length > 100) {
    return res.status(400).json({ error: 'Password harus 3–100 karakter' });
  }

  try {
    const user = await db.registerPengguna(username, password);
    setCookieLogin(res, user);
    res.status(201).json({ user });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY' || err.code === '23505') {
      return res.status(409).json({ error: 'Username sudah terdaftar, silakan login' });
    }
    console.error('[AUTH] Register error:', err.message);
    res.status(500).json({ error: 'Gagal mendaftarkan akun' });
  }
});

app.post('/api/auth/login', async (req, res) => {
  if (!dbReady) return res.status(503).json({ error: 'Database belum terhubung' });
  const username = String(req.body?.username || '').trim();
  const password = String(req.body?.password || '').trim();

  if (!username || !password) {
    return res.status(400).json({ error: 'Username dan password wajib diisi' });
  }

  try {
    const user = await db.loginPengguna(username, password);
    if (!user) {
      return res.status(401).json({ error: 'Username atau password salah' });
    }
    setCookieLogin(res, user);
    res.json({ user });
  } catch (err) {
    console.error('[AUTH] Login error:', err.message);
    res.status(500).json({ error: 'Gagal memproses login' });
  }
});

app.post('/api/auth/logout', (req, res) => {
  hapusCookieLogin(res);
  res.json({ ok: true });
});

// ===================== ROUTES LIVE & HISTORI =====================
app.get('/api/live', wajibLogin, async (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();

  sseClients.add(res);

  let closed = false;
  let keepAlive = null;
  const cleanup = () => {
    if (closed) return;
    closed = true;
    if (keepAlive) clearInterval(keepAlive);
    sseClients.delete(res);
  };
  req.on('close', cleanup);

  let riwayatAktif = [];
  if (dbReady && sesiAktif) {
    try {
      riwayatAktif = await db.ambilDataTerbaruSesi(sesiAktif.id, 60);
    } catch (err) {
      console.error('[LIVE] Gagal muat sesi aktif:', err.message);
    }
  }

  if (closed || res.writableEnded) return;

  res.write(
    `event: init\ndata: ${JSON.stringify({
      rekam: Boolean(sesiAktif),
      sesiAktif,
      mqttConnected,
      dbReady,
      riwayatAktif,
    })}\n\n`
  );

  keepAlive = setInterval(() => {
    try {
      res.write(': ping\n\n');
    } catch {
      cleanup();
    }
  }, 25000);
  keepAlive.unref();
});

app.get('/api/sesi', wajibLogin, async (req, res) => {
  if (!dbReady) return res.status(503).json({ error: 'Database belum terhubung' });
  try {
    const sesi = await db.daftarSesi();
    res.json({ sesi });
  } catch (err) {
    console.error('[API] /api/sesi error:', err.message);
    res.status(500).json({ error: 'Gagal mengambil daftar rekaman' });
  }
});

app.get('/api/sesi/:id', wajibLogin, async (req, res) => {
  if (!dbReady) return res.status(503).json({ error: 'Database belum terhubung' });
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ error: 'ID rekaman tidak valid' });
  }
  try {
    const hasil = await db.detailSesi(id);
    if (!hasil) return res.status(404).json({ error: 'Rekaman tidak ditemukan' });
    res.json(hasil);
  } catch (err) {
    console.error('[API] /api/sesi/:id error:', err.message);
    res.status(500).json({ error: 'Gagal mengambil data rekaman' });
  }
});

app.patch('/api/sesi/:id', wajibLogin, async (req, res) => {
  if (!dbReady) return res.status(503).json({ error: 'Database belum terhubung' });
  const id = Number(req.params.id);
  const nama = String(req.body?.nama || '').trim();
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ error: 'ID rekaman tidak valid' });
  }
  if (nama.length < 1 || nama.length > 50) {
    return res.status(400).json({ error: 'Nama rekaman harus 1–50 karakter' });
  }
  try {
    const hasil = await db.ubahNamaSesi(id, nama);
    if (!hasil) return res.status(404).json({ error: 'Rekaman tidak ditemukan' });
    if (sesiAktif && String(sesiAktif.id) === String(id)) {
      sesiAktif = { ...sesiAktif, nama_rekaman: hasil.nama_rekaman };
      broadcastStatus();
    }
    res.json({ sesi: hasil });
  } catch (err) {
    console.error('[API] PATCH /api/sesi/:id error:', err.message);
    res.status(500).json({ error: 'Gagal mengubah nama rekaman' });
  }
});

app.delete('/api/sesi/:id', wajibLogin, async (req, res) => {
  if (!dbReady) return res.status(503).json({ error: 'Database belum terhubung' });
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ error: 'ID rekaman tidak valid' });
  }
  try {
    if (sesiAktif && String(sesiAktif.id) === String(id)) {
      sesiAktif = null;
      broadcastStatus();
    }
    const ok = await db.hapusSesi(id);
    if (!ok) return res.status(404).json({ error: 'Rekaman tidak ditemukan' });
    res.json({ ok: true });
  } catch (err) {
    console.error('[API] DELETE /api/sesi/:id error:', err.message);
    res.status(500).json({ error: 'Gagal menghapus rekaman' });
  }
});

app.get('*', (req, res) => {
  const indexPath = path.join(reactDist, 'index.html');
  if (fs.existsSync(indexPath)) return res.sendFile(indexPath);
  res.status(503).send('Frontend React belum dibuild. Jalankan: npm run build di folder web/');
});

app.use((err, req, res, next) => {
  console.error('[WEB] Unhandled error:', err?.message || err);
  if (res.headersSent) return next(err);
  res.status(500).json({ error: 'Terjadi kesalahan pada server' });
});

// ===================== STARTUP & SHUTDOWN =====================
async function cobaKoneksiDB() {
  if (dbReady) return;
  try {
    await db.initDB();
    dbReady = true;
    sesiAktif = await db.ambilSesiAktif();
    console.log(
      `[DB] ${db.dbType} siap.` + (sesiAktif ? ` Melanjutkan ${sesiAktif.nama_rekaman}.` : '')
    );
    broadcastStatus();
  } catch (err) {
    console.error(`[DB] Gagal koneksi ${db.dbType}, akan coba lagi dalam 10 detik:`, err.message);
  }
}

async function start() {
  await cobaKoneksiDB();
  const dbRetry = setInterval(() => {
    if (dbReady) clearInterval(dbRetry);
    else cobaKoneksiDB();
  }, 10000);
  dbRetry.unref();

  mulaiMQTT();

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`[WEB] Server berjalan di port ${PORT} (${IS_PROD ? 'production' : 'development'})`);
  });

  let shuttingDown = false;
  const shutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    clearInterval(dbRetry);
    if (mqttClient) mqttClient.end(true);
    for (const res of sseClients) {
      try {
        res.end();
      } catch {
        // Abaikan error saat menutup stream SSE
      }
    }
    sseClients.clear();

    const forceTimer = setTimeout(() => process.exit(0), 5000);
    forceTimer.unref();

    server.close(async () => {
      await db.closeDB().catch(() => {});
      process.exit(0);
    });
  };

  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
  process.on('unhandledRejection', (reason) => {
    console.error('[WEB] Unhandled rejection:', reason?.message || reason);
  });
}

start().catch((err) => {
  console.error('[FATAL] Gagal menjalankan server:', err?.message || err);
  process.exit(1);
});
