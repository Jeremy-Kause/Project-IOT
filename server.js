require('dotenv').config();
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const express = require('express');
const mqtt = require('mqtt');
const db = require('./db');

const PORT = Number(process.env.PORT) || 3001;
const MQTT_BROKER = process.env.MQTT_BROKER || 'mqtt://broker.emqx.io:1883';
const TOPIC_GYRO = process.env.TOPIC_GYRO || 'jerdan/iot/gyro';
const TOPIC_CONTROL = process.env.TOPIC_CONTROL || 'jerdan/iot/control';

const app = express();
app.use(express.json());

const reactDist = path.join(__dirname, 'client', 'dist');
if (fs.existsSync(reactDist)) {
  app.use(express.static(reactDist));
}

// ===================== STATE RUNTIME =====================
let dbReady = false;
let mqttConnected = false;
let sesiAktif = null;
let prosesSesiPromise = null;
const sseClients = new Set();
const loginSessions = new Map();

// ===================== HELPER COOKIE & AUTH =====================
function ambilTokenCookie(req) {
  const header = req.headers.cookie || '';
  for (const part of header.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === 'sid') return decodeURIComponent(v.join('='));
  }
  return null;
}

function setCookieLogin(res, token) {
  const maxAge = 7 * 24 * 60 * 60;
  res.setHeader(
    'Set-Cookie',
    `sid=${encodeURIComponent(token)}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${maxAge}`
  );
}

function hapusCookieLogin(res) {
  res.setHeader('Set-Cookie', 'sid=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0');
}

function wajibLogin(req, res, next) {
  const token = ambilTokenCookie(req);
  const user = token ? loginSessions.get(token) : null;
  if (!user) return res.status(401).json({ error: 'Silakan login terlebih dahulu' });
  req.user = user;
  next();
}

// ===================== HELPER SSE (LIVE) =====================
function kirimSSE(event, payload) {
  const pesan = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const res of sseClients) {
    res.write(pesan);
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
  if (!prosesSesiPromise) {
    prosesSesiPromise = db.mulaiSesi().finally(() => {
      prosesSesiPromise = null;
    });
  }
  sesiAktif = await prosesSesiPromise;
  console.log(`[SESI] Mulai ${sesiAktif.nama_rekaman} (id=${sesiAktif.id})`);
  broadcastStatus();
}

async function tanganiStop() {
  if (!dbReady) return;
  const id = sesiAktif ? sesiAktif.id : null;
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
  const client = mqtt.connect(MQTT_BROKER, {
    reconnectPeriod: 5000,
    clientId: `web-getaran-${Math.random().toString(16).slice(2, 10)}`,
  });

  client.on('connect', () => {
    mqttConnected = true;
    console.log(`[MQTT] Terhubung ke ${MQTT_BROKER}`);
    client.subscribe([TOPIC_GYRO, TOPIC_CONTROL], (err) => {
      if (err) console.error('[MQTT] Gagal subscribe:', err.message);
      else console.log(`[MQTT] Subscribe: ${TOPIC_GYRO}, ${TOPIC_CONTROL}`);
    });
    broadcastStatus();
  });

  client.on('close', () => {
    mqttConnected = false;
    broadcastStatus();
  });

  client.on('error', (err) => {
    console.error('[MQTT] Error:', err.message);
  });

  client.on('message', async (topic, message) => {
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
  res.json({ ok: true, dbReady, mqttConnected, rekam: Boolean(sesiAktif) });
});

app.get('/api/auth/me', (req, res) => {
  const token = ambilTokenCookie(req);
  const user = token ? loginSessions.get(token) : null;
  res.json({ user: user || null });
});

app.post('/api/auth/register', async (req, res) => {
  if (!dbReady) return res.status(503).json({ error: 'Database belum terhubung' });
  const username = String(req.body?.username || '').trim();
  const password = String(req.body?.password || '').trim();

  if (username.length < 3) {
    return res.status(400).json({ error: 'Username (Nama/NIM) minimal 3 karakter' });
  }
  if (password.length < 3) {
    return res.status(400).json({ error: 'Password minimal 3 karakter' });
  }

  try {
    const user = await db.registerPengguna(username, password);
    const token = crypto.randomBytes(24).toString('hex');
    loginSessions.set(token, user);
    setCookieLogin(res, token);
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
    const token = crypto.randomBytes(24).toString('hex');
    loginSessions.set(token, user);
    setCookieLogin(res, token);
    res.json({ user });
  } catch (err) {
    console.error('[AUTH] Login error:', err.message);
    res.status(500).json({ error: 'Gagal memproses login' });
  }
});

app.post('/api/auth/logout', (req, res) => {
  const token = ambilTokenCookie(req);
  if (token) loginSessions.delete(token);
  hapusCookieLogin(res);
  res.json({ ok: true });
});

// ===================== ROUTES LIVE & HISTORI =====================
app.get('/api/live', wajibLogin, async (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();

  sseClients.add(res);

  let riwayatAktif = [];
  if (dbReady && sesiAktif) {
    try {
      riwayatAktif = await db.ambilDataTerbaruSesi(sesiAktif.id, 60);
    } catch (err) {
      console.error('[LIVE] Gagal muat sesi aktif:', err.message);
    }
  }

  res.write(
    `event: init\ndata: ${JSON.stringify({
      rekam: Boolean(sesiAktif),
      sesiAktif,
      mqttConnected,
      dbReady,
      riwayatAktif,
    })}\n\n`
  );

  const keepAlive = setInterval(() => res.write(': ping\n\n'), 25000);
  req.on('close', () => {
    clearInterval(keepAlive);
    sseClients.delete(res);
  });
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

app.get('*', (req, res) => {
  const indexPath = path.join(reactDist, 'index.html');
  if (fs.existsSync(indexPath)) return res.sendFile(indexPath);
  res.status(503).send('Frontend React belum dibuild. Jalankan: npm run build di folder web/');
});

// ===================== STARTUP =====================
async function start() {
  try {
    await db.initDB();
    dbReady = true;
    sesiAktif = await db.ambilSesiAktif();
    console.log(
      `[DB] ${db.dbType} siap.` + (sesiAktif ? ` Melanjutkan ${sesiAktif.nama_rekaman}.` : '')
    );
  } catch (err) {
    console.error(`[DB] Gagal koneksi ${db.dbType}:`, err.message);
  }

  mulaiMQTT();

  app.listen(PORT, () => {
    console.log(`[WEB] Server berjalan di http://localhost:${PORT}`);
  });
}

start();
