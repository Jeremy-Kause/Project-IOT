import React, { useCallback, useEffect, useMemo, useState } from 'react';
import HistoriToolbar from './HistoriToolbar';
import HistoriChartCard from './HistoriChartCard';
import HistoriTableCard from './HistoriTableCard';
import { fmtTanggal, kunciTanggal } from '../utils/format';

async function bacaJsonAman(res) {
  const text = await res.text();
  try {
    return text ? JSON.parse(text) : {};
  } catch {
    throw new Error('Server sedang tidak merespons. Coba muat ulang beberapa saat lagi.');
  }
}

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
      const json = await bacaJsonAman(res);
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
        const json = await bacaJsonAman(res);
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
    '';

  const mulaiUbahNama = () => {
    if (!selectedId || busy) return;
    setError('');
    setDraftNama(namaTerpilih || 'rekaman ini');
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
      const json = await bacaJsonAman(res);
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
    if (!window.confirm(`Hapus ${namaTerpilih || 'rekaman ini'}?`)) return;
    setBusy(true);
    setError('');
    try {
      const res = await fetch(`/api/sesi/${selectedId}`, { method: 'DELETE' });
      const json = await bacaJsonAman(res);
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

  const dataRekaman = detail?.data || [];

  return (
    <div className="histori-stack">
      <HistoriToolbar
        daftarTanggal={daftarTanggal}
        selectedTanggal={selectedTanggal}
        onChangeTanggal={setSelectedTanggal}
        rekamanDiTanggal={rekamanDiTanggal}
        selectedId={selectedId}
        onChangeSesi={setSelectedId}
        busy={busy}
        onStartRename={mulaiUbahNama}
        onDelete={handleHapus}
        onRefresh={muatDaftarSesi}
        editingNama={editingNama}
        draftNama={draftNama}
        onChangeDraftNama={setDraftNama}
        onSubmitNama={handleSimpanNama}
        onCancelNama={() => setEditingNama(false)}
        error={error}
      />

      <HistoriChartCard
        namaRekaman={selectedId ? namaTerpilih : ''}
        data={dataRekaman}
        loading={loading}
      />

      <HistoriTableCard data={dataRekaman} loading={loading} />
    </div>
  );
}
