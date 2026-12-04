"use client";

import { useState } from "react";

export interface TimeSeriesPoint {
  date: string;
  clicks: number | null;
  impressions: number | null;
  ctr: number | null;
  position: number | null;
  organicSessions: number | null;
}

interface AnalyticsTrendChartProps {
  data: TimeSeriesPoint[];
  gscConnected: boolean;
  ga4Connected: boolean;
}

export function AnalyticsTrendChart({
  data,
  gscConnected,
  ga4Connected,
}: AnalyticsTrendChartProps) {
  const [showClicks, setShowClicks] = useState(true);
  const [showImpressions, setShowImpressions] = useState(true);
  const [showSessions, setShowSessions] = useState(true);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  if (data.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-600">
        No daily time-series rows found for this date range. Sync Search Console or GA4 data to view
        daily trends.
      </div>
    );
  }

  const width = 920;
  const height = 270;
  const padLeft = 48;
  const padRight = 48;
  const padTop = 20;
  const padBottom = 34;
  const innerW = width - padLeft - padRight;
  const innerH = height - padTop - padBottom;

  const maxPrimary = Math.max(
    1,
    ...data.map((d) =>
      Math.max(
        showClicks && gscConnected ? d.clicks ?? 0 : 0,
        showSessions && ga4Connected ? d.organicSessions ?? 0 : 0
      )
    )
  );
  const maxImpr = Math.max(
    1,
    ...data.map((d) => (showImpressions && gscConnected ? d.impressions ?? 0 : 0))
  );

  const xFor = (i: number) =>
    data.length <= 1 ? padLeft + innerW / 2 : padLeft + (i / (data.length - 1)) * innerW;
  const yPrimary = (v: number) => padTop + innerH - (v / maxPrimary) * innerH;
  const yImpr = (v: number) => padTop + innerH - (v / maxImpr) * innerH;

  function buildPolyline(
    getter: (pt: TimeSeriesPoint) => number | null,
    yMapper: (v: number) => number
  ): string {
    const pts: string[] = [];
    data.forEach((pt, idx) => {
      const val = getter(pt);
      if (val !== null) {
        pts.push(`${xFor(idx).toFixed(1)},${yMapper(val).toFixed(1)}`);
      }
    });
    return pts.join(" ");
  }

  const clicksPoints =
    showClicks && gscConnected ? buildPolyline((d) => d.clicks, yPrimary) : "";
  const sessionsPoints =
    showSessions && ga4Connected ? buildPolyline((d) => d.organicSessions, yPrimary) : "";
  const imprPoints =
    showImpressions && gscConnected ? buildPolyline((d) => d.impressions, yImpr) : "";

  const hovered = hoverIdx !== null ? data[hoverIdx] ?? null : null;
  const labelIndices =
    data.length <= 5
      ? data.map((_, i) => i)
      : [0, Math.floor(data.length / 2), data.length - 1];

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-base font-semibold text-slate-900">Daily Performance Trend</h2>
        <div className="flex flex-wrap items-center gap-4 text-xs font-medium">
          {gscConnected && (
            <label className="flex cursor-pointer items-center gap-1.5 text-slate-700">
              <input
                type="checkbox"
                checked={showClicks}
                onChange={(e) => setShowClicks(e.target.checked)}
                className="rounded border-slate-300 text-indigo-600"
              />
              <span className="inline-block h-2.5 w-2.5 rounded-full bg-indigo-600" />
              GSC Clicks
            </label>
          )}
          {gscConnected && (
            <label className="flex cursor-pointer items-center gap-1.5 text-slate-700">
              <input
                type="checkbox"
                checked={showImpressions}
                onChange={(e) => setShowImpressions(e.target.checked)}
                className="rounded border-slate-300 text-sky-500"
              />
              <span className="inline-block h-2.5 w-2.5 rounded-full bg-sky-500" />
              GSC Impressions (right axis)
            </label>
          )}
          {ga4Connected && (
            <label className="flex cursor-pointer items-center gap-1.5 text-slate-700">
              <input
                type="checkbox"
                checked={showSessions}
                onChange={(e) => setShowSessions(e.target.checked)}
                className="rounded border-slate-300 text-emerald-600"
              />
              <span className="inline-block h-2.5 w-2.5 rounded-full bg-emerald-600" />
              GA4 Organic Sessions
            </label>
          )}
        </div>
      </div>

      <div className="relative mt-4">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="h-64 w-full overflow-visible"
          role="img"
          aria-label="Daily organic search trend chart"
          onMouseLeave={() => setHoverIdx(null)}
        >
          {[0, 0.25, 0.5, 0.75, 1].map((t) => {
            const y = padTop + innerH * (1 - t);
            const primaryVal = Math.round(maxPrimary * t);
            const imprVal = Math.round(maxImpr * t);
            return (
              <g key={t}>
                <line
                  x1={padLeft}
                  y1={y}
                  x2={width - padRight}
                  y2={y}
                  stroke="#e2e8f0"
                  strokeDasharray="3 3"
                />
                <text
                  x={padLeft - 6}
                  y={y + 3}
                  textAnchor="end"
                  className="fill-slate-400 text-[10px]"
                >
                  {primaryVal.toLocaleString()}
                </text>
                {showImpressions && gscConnected && (
                  <text
                    x={width - padRight + 6}
                    y={y + 3}
                    textAnchor="start"
                    className="fill-sky-600 text-[10px]"
                  >
                    {imprVal.toLocaleString()}
                  </text>
                )}
              </g>
            );
          })}

          {imprPoints && (
            <polyline
              fill="none"
              stroke="#0ea5e9"
              strokeWidth="2"
              strokeDasharray="4 2"
              points={imprPoints}
            />
          )}
          {clicksPoints && (
            <polyline fill="none" stroke="#4f46e5" strokeWidth="2.5" points={clicksPoints} />
          )}
          {sessionsPoints && (
            <polyline fill="none" stroke="#059669" strokeWidth="2.5" points={sessionsPoints} />
          )}

          {labelIndices.map((idx) => (
            <text
              key={idx}
              x={xFor(idx)}
              y={height - 8}
              textAnchor="middle"
              className="fill-slate-500 text-[10px]"
            >
              {data[idx]!.date}
            </text>
          ))}

          {hoverIdx !== null && (
            <line
              x1={xFor(hoverIdx)}
              y1={padTop}
              x2={xFor(hoverIdx)}
              y2={padTop + innerH}
              stroke="#94a3b8"
              strokeWidth="1"
            />
          )}

          {data.map((d, idx) => {
            const sliceW = data.length <= 1 ? innerW : innerW / (data.length - 1);
            return (
              <rect
                key={d.date}
                x={xFor(idx) - sliceW / 2}
                y={padTop}
                width={Math.max(8, sliceW)}
                height={innerH}
                fill="transparent"
                onMouseEnter={() => setHoverIdx(idx)}
              />
            );
          })}
        </svg>

        {hovered && (
          <div className="mt-2 flex flex-wrap items-center gap-4 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700">
            <span className="font-semibold text-slate-900">{hovered.date}</span>
            {gscConnected && (
              <>
                <span>
                  Clicks: <strong>{hovered.clicks?.toLocaleString() ?? "—"}</strong>
                </span>
                <span>
                  Impressions: <strong>{hovered.impressions?.toLocaleString() ?? "—"}</strong>
                </span>
                <span>
                  Avg Position:{" "}
                  <strong>
                    {hovered.position !== null ? hovered.position.toFixed(1) : "—"}
                  </strong>
                </span>
              </>
            )}
            {ga4Connected && (
              <span>
                Organic Sessions:{" "}
                <strong>{hovered.organicSessions?.toLocaleString() ?? "—"}</strong>
              </span>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
