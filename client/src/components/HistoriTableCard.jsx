import React, { useMemo } from 'react';
import { fmtJam } from '../utils/format';

export default function HistoriTableCard({ data = [], loading = false }) {
  const ringkasan = useMemo(() => {
    let RINGAN = 0;
    let SEDANG = 0;
    let BERAT = 0;
    for (const r of data) {
      if (r.status === 'RINGAN') RINGAN += 1;
      else if (r.status === 'SEDANG') SEDANG += 1;
      else if (r.status === 'BERAT') BERAT += 1;
    }
    return { total: data.length, RINGAN, SEDANG, BERAT };
  }, [data]);

  return (
    <section className="card panel">
      <div className="panel-head">
        <h2>Data Rekaman</h2>
        {!loading && (
          <span className="pill pill-light">
            {ringkasan.total.toLocaleString('id-ID')} data
          </span>
        )}
      </div>

      {loading ? (
        <div className="table-empty">Memuat...</div>
      ) : data.length === 0 ? (
        <div className="table-empty">Belum ada data</div>
      ) : (
        <>
          <div className="table-meta">
            <span className="table-breakdown">
              Ringan: {ringkasan.RINGAN} · Sedang: {ringkasan.SEDANG} · Berat: {ringkasan.BERAT}
            </span>
          </div>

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
                {data.map((r) => (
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
        </>
      )}
    </section>
  );
}
