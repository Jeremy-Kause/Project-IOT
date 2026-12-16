import React, { useEffect, useRef, useState } from 'react';
import AuthView from './components/AuthView';
import LiveView from './components/LiveView';
import HistoriView from './components/HistoriView';

export default function App() {
  const [user, setUser] = useState(null);
  const [cekAuth, setCekAuth] = useState(true);
  const [tab, setTab] = useState('live');

  const [rekam, setRekam] = useState(false);
  const [sesiAktif, setSesiAktif] = useState(null);
  const [dataLive, setDataLive] = useState([]);
  const [historiSignal, setHistoriSignal] = useState(0);

  const sesiAktifIdRef = useRef(null);

  useEffect(() => {
    fetch('/api/auth/me')
      .then((r) => r.json())
      .then((json) => setUser(json.user || null))
      .catch(() => setUser(null))
      .finally(() => setCekAuth(false));
  }, []);

  useEffect(() => {
    if (!user) return;
    const es = new EventSource('/api/live');

    es.addEventListener('init', (e) => {
      try {
        const state = JSON.parse(e.data);
        setRekam(Boolean(state.rekam));
        setSesiAktif(state.sesiAktif || null);
        sesiAktifIdRef.current = state.sesiAktif ? state.sesiAktif.id : null;
        setDataLive(Array.isArray(state.riwayatAktif) ? state.riwayatAktif : []);
      } catch {
        // Abaikan frame SSE yang tidak valid
      }
    });

    es.addEventListener('status', (e) => {
      try {
        const state = JSON.parse(e.data);
        setRekam(Boolean(state.rekam));
        setSesiAktif(state.sesiAktif || null);

        const nextId = state.sesiAktif ? state.sesiAktif.id : null;
        if (nextId !== sesiAktifIdRef.current) {
          sesiAktifIdRef.current = nextId;
          if (nextId) setDataLive([]);
          setHistoriSignal((n) => n + 1);
        }
      } catch {
        // Abaikan frame SSE yang tidak valid
      }
    });

    es.addEventListener('data', (e) => {
      try {
        const row = JSON.parse(e.data);
        setDataLive((prev) => {
          const next = [...prev, row];
          return next.length > 60 ? next.slice(-60) : next;
        });
      } catch {
        // Abaikan frame SSE yang tidak valid
      }
    });

    return () => es.close();
  }, [user]);

  const handleLogout = async () => {
    try {
      await fetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // Tetap keluar di UI meski jaringan sedang bermasalah
    }
    setUser(null);
    setDataLive([]);
    setRekam(false);
    setSesiAktif(null);
  };

  if (cekAuth) {
    return <div className="loading-screen">Memuat...</div>;
  }

  if (!user) {
    return <AuthView onSuccess={(u) => setUser(u)} />;
  }

  return (
    <div className="app">
      <header className="topbar">
        <div className="topbar-inner">
          <div className="brand">
            <h1>Monitoring Getaran</h1>
          </div>

          <nav className="tabs" role="tablist">
            <button
              className={`tab ${tab === 'live' ? 'active' : ''}`}
              onClick={() => setTab('live')}
            >
              Live
            </button>
            <button
              className={`tab ${tab === 'histori' ? 'active' : ''}`}
              onClick={() => setTab('histori')}
            >
              Histori
            </button>
          </nav>

          <div className="user-area">
            <span className="user-name">{user.username}</span>
            <button className="btn btn-outline" onClick={handleLogout}>
              Keluar
            </button>
          </div>
        </div>
      </header>

      <main className="container">
        {tab === 'live' ? (
          <LiveView rekam={rekam} sesiAktif={sesiAktif} dataLive={dataLive} />
        ) : (
          <HistoriView refreshSignal={historiSignal} />
        )}
      </main>
    </div>
  );
}
