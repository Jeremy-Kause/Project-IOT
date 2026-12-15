import React, { useEffect, useMemo, useState } from 'react';
import {
  Brush,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { fmtJam } from '../utils/format';

function CustomTooltip({ active, payload }) {
  if (!active || !payload || payload.length === 0) return null;
  const item = payload[0].payload;
  return (
    <div className="chart-tooltip">
      <div className="tooltip-time">{item.waktuLabel}</div>
      <div className="tooltip-val">
        <strong>{Number(item.rms).toFixed(2)} dps</strong>
      </div>
      {item.status && <div className="tooltip-status">{item.status}</div>}
    </div>
  );
}

export default function VibrationChart({
  data = [],
  showBrush = false,
  emptyText = 'Belum ada data',
}) {
  const [isMobile, setIsMobile] = useState(
    () => typeof window !== 'undefined' && window.innerWidth <= 640
  );

  useEffect(() => {
    const onResize = () => setIsMobile(window.innerWidth <= 640);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const chartData = useMemo(
    () =>
      data.map((d) => ({
        waktuLabel: fmtJam(d.waktu),
        rms: Number(d.rms) || 0,
        status: d.status,
      })),
    [data]
  );

  if (chartData.length === 0) {
    return <div className="chart-empty">{emptyText}</div>;
  }

  const withBrush = showBrush && chartData.length > 20;
  const chartHeight = isMobile ? (withBrush ? 310 : 265) : withBrush ? 410 : 370;

  return (
    <div className="chart-box">
      <ResponsiveContainer width="100%" height={chartHeight}>
        <LineChart
          data={chartData}
          margin={
            isMobile
              ? { top: 10, right: 10, left: 0, bottom: 16 }
              : { top: 14, right: 20, left: 12, bottom: 20 }
          }
        >
          <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" vertical={false} />
          <XAxis
            dataKey="waktuLabel"
            height={isMobile ? 38 : 46}
            minTickGap={isMobile ? 40 : 50}
            tick={{ fontSize: isMobile ? 12 : 14, fill: '#374151' }}
            axisLine={{ stroke: '#d1d5db' }}
            tickLine={false}
            label={{
              value: 'Waktu',
              position: 'insideBottom',
              offset: isMobile ? 2 : 4,
              fill: '#6b7280',
              fontSize: isMobile ? 12 : 13,
            }}
          />
          <YAxis
            domain={[0, 'auto']}
            width={isMobile ? 38 : 58}
            tick={{ fontSize: isMobile ? 12 : 14, fill: '#374151' }}
            axisLine={false}
            tickLine={false}
            label={
              isMobile
                ? undefined
                : {
                    value: 'RMS (dps)',
                    angle: -90,
                    position: 'insideLeft',
                    fill: '#6b7280',
                    fontSize: 13,
                  }
            }
          />
          <Tooltip content={<CustomTooltip />} />
          <Line
            type="monotone"
            dataKey="rms"
            stroke="#2563eb"
            strokeWidth={isMobile ? 2 : 2.4}
            dot={false}
            activeDot={{ r: 5, fill: '#2563eb', stroke: '#ffffff', strokeWidth: 2 }}
            isAnimationActive={false}
          />
          {withBrush && (
            <Brush
              dataKey="waktuLabel"
              height={isMobile ? 32 : 28}
              stroke="#111111"
              fill="#fafafa"
              travellerWidth={isMobile ? 12 : 10}
            />
          )}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
