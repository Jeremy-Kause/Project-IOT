import React, { useCallback, useEffect, useState } from 'react';
import VibrationChart from './VibrationChart';
import { fmtJam, fmtTanggal } from '../utils/format';

export default function HistoriView({ refreshSignal }) {
  const [sesiList, setSesiList] = useState([]);
  const [selectedId, setSelectedId] = useState('');
  const [detail, setDetail] = useState(null);
  const [loading, setLoading] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState('');

  const muatDaftarSesi = useCallback(async () => {
    setError('');
    try {
      const res = await fetch('/api/sesi');
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Gagal memuat daftar');
      const list = json.sesi || [];
      setSesiList(list);
      setSelectedId((prev) => {
        if (prev && list.some((s) => String(s.id) === String(prev))) return prev;
        return list.length > 0 ? String(list[0].id) : '';
      });
    } catch (err) {
      setError(err.message);
    }
  }, []);

  useEffect(() => {
    muatDaftarSesi();
  }, [refreshSignal, muatDaftarSesi]);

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

  const tanggalRekam = detail?.sesi ? fmtTanggal(detail.sesi.waktu_mulai) : '';
  const namaTerpilih =
    detail?.sesi?.nama_rekaman ||
    sesiList.find((s) => String(s.id) === String(selectedId))?.nama_rekaman ||
    'rekaman ini';

  const handleHapus = async () => {
    if (!selectedId || deleting) return;
    if (!window.confirm(`Hapus ${namaTerpilih}?`)) return;
    setDeleting(true);
    setError('');
    try {
      const res = await fetch(`/api/sesi/${selectedId}`, { method: 'DELETE' });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Gagal menghapus rekaman');
      setSelectedId('');
      setDetail(null);
      await muatDaftarSesi();
    } catch (err) {
      setError(err.message);
    } finally {
      setDeleting(false);
    }
  };

  return (
    <section className="card panel">
      <div className="histori-bar">
        <select
          className="rekaman-select"
          aria-label="Pilih Rekaman"
          value={selectedId}
          onChange={(e) => setSelectedId(e.target.value)}
          disabled={sesiList.length === 0}
        >
          {sesiList.length === 0 ? (
            <option value="">Belum ada rekaman</option>
          ) : (
            sesiList.map((s) => (
              <option key={s.id} value={s.id}>
                {s.nama_rekaman}
              </option>
            ))
          )}
        </select>

        {tanggalRekam && <span className="date-label">{tanggalRekam}</span>}

        <div className="histori-actions">
          <button
            className="btn btn-outline btn-danger"
            onClick={handleHapus}
            disabled={!selectedId || deleting}
          >
            {deleting ? 'Menghapus...' : 'Hapus'}
          </button>
          <button className="btn btn-primary" onClick={muatDaftarSesi}>
            Refresh
          </button>
        </div>
      </div>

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
