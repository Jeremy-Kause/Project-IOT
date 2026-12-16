import React from 'react';
import VibrationChart from './VibrationChart';

export default function HistoriChartCard({ namaRekaman, data = [], loading = false }) {
  return (
    <section className="card panel">
      <div className="panel-head">
        <h2>{namaRekaman ? `Grafik — ${namaRekaman}` : 'Grafik Getaran'}</h2>
      </div>

      {loading ? (
        <div className="chart-empty">Memuat...</div>
      ) : (
        <VibrationChart data={data} showBrush={true} emptyText="Belum ada data" />
      )}
    </section>
  );
}
