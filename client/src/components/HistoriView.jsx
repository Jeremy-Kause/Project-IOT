import React, { useCallback, useEffect, useMemo, useState } from 'react';
import VibrationChart from './VibrationChart';
import { fmtJam, fmtTanggal, kunciTanggal } from '../utils/format';

export default function HistoriView({ refreshSignal }) {
  const [sesiList, setSesiList] = useState([]);
  const [selectedTanggal, setSelectedTanggal] = useState('');
  const [selectedId, setSelectedId] = useState('');
  const [detail, setDetail] = useState(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [editingNama, setEditingNama] = useState(false);
  const [draftNama, setDraftNama] = useState('');
  const [error, setError] = useState('');

  const muatDaftarSesi = useCallback(async () => {
    setError('');
    try {
      const res = await fetch('/api/sesi');
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Gagal memuat daftar');
      setSesiList(json.sesi || []);
    } catch (err) {
      setError(err.message);
    }
  }, []);

  useEffect(() => {
    muatDaftarSesi();
  }, [refreshSignal, muatDaftarSesi]);

  // Kelompokkan daftar rekaman berdasarkan tanggal (terbaru di atas)
  const daftarTanggal = useMemo(() => {
    const map = new Map();
    for (const s of sesiList) {
      const key = kunciTanggal(s.waktu_mulai);
      if (!key) continue;
      if (!map.has(key)) {
        map.set(key, { key, label: fmtTanggal(s.waktu_mulai), items: [] });
      }
      map.get(key).items.push(s);
    }
    return Array.from(map.values());
  }, [sesiList]);

  // Pastikan tanggal terpilih selalu valid
  useEffect(() => {
    if (daftarTanggal.length === 0) {
      setSelectedTanggal('');
      return;
    }
    setSelectedTanggal((prev) =>
      prev && daftarTanggal.some((t) => t.key === prev) ? prev : daftarTanggal[0].key
    );
  }, [daftarTanggal]);

  // Daftar rekaman yang hanya ada pada tanggal terpilih
  const rekamanDiTanggal = useMemo(() => {
    const grup = daftarTanggal.find((t) => t.key === selectedTanggal);
    return grup ? grup.items : [];
  }, [daftarTanggal, selectedTanggal]);

  // Pastikan rekaman terpilih selalu valid di dalam tanggal terpilih
  useEffect(() => {
    if (rekamanDiTanggal.length === 0) {
      setSelectedId('');
      return;
    }
    setSelectedId((prev) =>
      prev && rekamanDiTanggal.some((s) => String(s.id) === String(prev))
        ? prev
        : String(rekamanDiTanggal[0].id)
    );
  }, [rekamanDiTanggal]);

  // Muat detail grafik & tabel untuk rekaman terpilih
  useEffect(() => {
    if (!selectedId) {
      setDetail(null);
      return;
    }
    let aktif = true;
    setLoading(true);
    setError('');
    fetch(`/api/sesi/${selectedId}`)
      .then(async (res) => {
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || 'Gagal memuat data');
        return json;
      })
      .then((json) => {
        if (aktif) setDetail(json);
      })
      .catch((err) => {
        if (aktif) setError(err.message);
      })
      .finally(() => {
        if (aktif) setLoading(false);
      });

    return () => {
      aktif = false;
    };
  }, [selectedId]);

  useEffect(() => {
    setEditingNama(false);
    setDraftNama('');
  }, [selectedId]);

  const namaTerpilih =
    detail?.sesi?.nama_rekaman ||
    rekamanDiTanggal.find((s) => String(s.id) === String(selectedId))?.nama_rekaman ||
    'rekaman ini';

  const mulaiUbahNama = () => {
    if (!selectedId || busy) return;
    setError('');
    setDraftNama(namaTerpilih);
    setEditingNama(true);
  };

  const handleSimpanNama = async (e) => {
    e.preventDefault();
    if (!selectedId || busy) return;
    const nama = draftNama.trim();
    if (!nama) return;

    setBusy(true);
    setError('');
    try {
      const res = await fetch(`/api/sesi/${selectedId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nama }),
      });
      const text = await res.text();
      let json = {};
      try {
        json = JSON.parse(text);
      } catch {
        throw new Error('Server belum di-restart. Jalankan ulang npm start di folder web.');
      }
      if (!res.ok) throw new Error(json.error || 'Gagal mengubah nama');

      setSesiList((prev) =>
        prev.map((s) => (String(s.id) === String(selectedId) ? { ...s, nama_rekaman: nama } : s))
      );
      setDetail((prev) =>
        prev ? { ...prev, sesi: { ...prev.sesi, nama_rekaman: nama } } : prev
      );
      setEditingNama(false);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleHapus = async () => {
    if (!selectedId || busy) return;
    if (!window.confirm(`Hapus ${namaTerpilih}?`)) return;
    setBusy(true);
    setError('');
    try {
      const res = await fetch(`/api/sesi/${selectedId}`, { method: 'DELETE' });
      const text = await res.text();
      let json = {};
      try {
        json = JSON.parse(text);
      } catch {
        throw new Error('Server belum di-restart. Jalankan ulang npm start di folder web.');
      }
      if (!res.ok) throw new Error(json.error || 'Gagal menghapus rekaman');
      setSelectedId('');
      setDetail(null);
      await muatDaftarSesi();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="card panel">
      <div className="histori-bar">
        <div className="histori-selects">
          <select
            className="rekaman-select"
            aria-label="Pilih Tanggal"
            value={selectedTanggal}
            onChange={(e) => setSelectedTanggal(e.target.value)}
            disabled={daftarTanggal.length === 0}
          >
            {daftarTanggal.length === 0 ? (
              <option value="">Belum ada tanggal</option>
            ) : (
              daftarTanggal.map((t) => (
                <option key={t.key} value={t.key}>
                  {t.label}
                </option>
              ))
            )}
          </select>

          <select
            className="rekaman-select"
            aria-label="Pilih Rekaman"
            value={selectedId}
            onChange={(e) => setSelectedId(e.target.value)}
            disabled={rekamanDiTanggal.length === 0}
          >
            {rekamanDiTanggal.length === 0 ? (
              <option value="">Belum ada rekaman</option>
            ) : (
              rekamanDiTanggal.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.nama_rekaman}
                </option>
              ))
            )}
          </select>
        </div>

        <div className="histori-actions">
          <button
            className="btn btn-outline"
            onClick={mulaiUbahNama}
            disabled={!selectedId || busy}
          >
            Ubah Nama
          </button>
          <button
            className="btn btn-outline btn-danger"
            onClick={handleHapus}
            disabled={!selectedId || busy}
          >
            Hapus
          </button>
          <button className="btn btn-primary" onClick={muatDaftarSesi}>
            Refresh
          </button>
        </div>
      </div>

      {editingNama && (
        <form className="rename-bar" onSubmit={handleSimpanNama}>
          <input
            type="text"
            className="rename-input"
            value={draftNama}
            onChange={(e) => setDraftNama(e.target.value)}
            maxLength={50}
            placeholder="Nama rekaman baru"
            autoFocus
            onKeyDown={(e) => {
              if (e.key === 'Escape') setEditingNama(false);
            }}
            required
          />
          <button type="submit" className="btn btn-primary" disabled={busy || !draftNama.trim()}>
            {busy ? 'Menyimpan...' : 'Simpan'}
          </button>
          <button
            type="button"
            className="btn btn-outline"
            onClick={() => setEditingNama(false)}
            disabled={busy}
          >
            Batal
          </button>
        </form>
      )}

      {error && <div className="alert-error">{error}</div>}

      {loading ? (
        <div className="chart-empty">Memuat...</div>
      ) : (
        <>
          <VibrationChart
            data={detail?.data || []}
            showBrush={true}
            emptyText="Belum ada data"
          />

          {detail?.data?.length > 0 && (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Waktu</th>
                    <th>RMS (dps)</th>
                    <th>Norm</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {detail.data.map((r) => (
                    <tr key={r.id}>
                      <td>{fmtJam(r.waktu)}</td>
                      <td>{Number(r.rms).toFixed(2)}</td>
                      <td>{Number(r.norm ?? 0).toFixed(3)}</td>
                      <td className="td-status">{r.status}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </section>
  );
}
