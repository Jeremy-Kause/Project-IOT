import React from 'react';

export default function HistoriToolbar({
  daftarTanggal,
  selectedTanggal,
  onChangeTanggal,
  rekamanDiTanggal,
  selectedId,
  onChangeSesi,
  busy,
  onStartRename,
  onDelete,
  onRefresh,
  editingNama,
  draftNama,
  onChangeDraftNama,
  onSubmitNama,
  onCancelNama,
  error,
}) {
  return (
    <section className="card panel histori-toolbar-card">
      <div className="histori-bar">
        <div className="histori-selects">
          <select
            className="rekaman-select"
            aria-label="Pilih Tanggal"
            value={selectedTanggal}
            onChange={(e) => onChangeTanggal(e.target.value)}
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
            onChange={(e) => onChangeSesi(e.target.value)}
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
            onClick={onStartRename}
            disabled={!selectedId || busy}
          >
            Ubah Nama
          </button>
          <button
            className="btn btn-outline btn-danger"
            onClick={onDelete}
            disabled={!selectedId || busy}
          >
            Hapus
          </button>
          <button className="btn btn-primary" onClick={onRefresh}>
            Refresh
          </button>
        </div>
      </div>

      {editingNama && (
        <form className="rename-bar" onSubmit={onSubmitNama}>
          <input
            type="text"
            className="rename-input"
            value={draftNama}
            onChange={(e) => onChangeDraftNama(e.target.value)}
            maxLength={50}
            placeholder="Nama rekaman baru"
            autoFocus
            onKeyDown={(e) => {
              if (e.key === 'Escape') onCancelNama();
            }}
            required
          />
          <button type="submit" className="btn btn-primary" disabled={busy || !draftNama.trim()}>
            {busy ? 'Menyimpan...' : 'Simpan'}
          </button>
          <button
            type="button"
            className="btn btn-outline"
            onClick={onCancelNama}
            disabled={busy}
          >
            Batal
          </button>
        </form>
      )}

      {error && <div className="alert-error">{error}</div>}
    </section>
  );
}
