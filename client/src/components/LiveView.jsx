import React from 'react';
import VibrationChart from './VibrationChart';

export default function LiveView({ rekam, sesiAktif, dataLive }) {
  return (
    <section className="card panel">
      <div className="panel-head">
        <h2>{rekam && sesiAktif ? `Live — ${sesiAktif.nama_rekaman}` : 'Live'}</h2>
        <span className={`pill ${rekam ? 'pill-dark' : 'pill-light'}`}>
          {rekam ? 'ON' : 'OFF'}
        </span>
      </div>

      <VibrationChart
        data={dataLive}
        showBrush={false}
        emptyText="Belum ada data"
      />
    </section>
  );
}
