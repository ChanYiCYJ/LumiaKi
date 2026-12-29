import styles from './SchemaChart.module.css';

export type SchemaChartType = 'bar' | 'line' | 'pie';

export interface SchemaChartPoint {
  label: string;
  value: number;
}

// Resolved by SchemaChart.module.css so the series palette follows the page
// theme (including the HTML data-theme overrides) without client JavaScript.
const PALETTE = Array.from({ length: 12 }, (_, index) => `var(--schema-chart-${index + 1})`);

const WIDTH = 640;
const HEIGHT = 220;
const PAD_X = 10;
const PAD_TOP = 24;
const PAD_BOTTOM = 48;
const PLOT_HEIGHT = HEIGHT - PAD_TOP - PAD_BOTTOM;

function formatValue(value: number): string {
  const rounded = Math.round(value * 100) / 100;
  if (Math.abs(rounded) >= 10_000) return `${Math.round(rounded / 100) / 10}k`;
  return String(rounded);
}

function shortLabel(label: string): string {
  const trimmed = label.trim();
  return trimmed.length > 6 ? `${trimmed.slice(0, 6)}…` : trimmed;
}

function polar(cx: number, cy: number, radius: number, angle: number) {
  return { x: cx + radius * Math.cos(angle), y: cy + radius * Math.sin(angle) };
}

function donutSegment(
  cx: number,
  cy: number,
  radius: number,
  inner: number,
  start: number,
  end: number,
): string {
  const large = end - start > Math.PI ? 1 : 0;
  const outerStart = polar(cx, cy, radius, start);
  const outerEnd = polar(cx, cy, radius, end);
  const innerEnd = polar(cx, cy, inner, end);
  const innerStart = polar(cx, cy, inner, start);
  return [
    `M ${outerStart.x} ${outerStart.y}`,
    `A ${radius} ${radius} 0 ${large} 1 ${outerEnd.x} ${outerEnd.y}`,
    `L ${innerEnd.x} ${innerEnd.y}`,
    `A ${inner} ${inner} 0 ${large} 0 ${innerStart.x} ${innerStart.y}`,
    'Z',
  ].join(' ');
}

/**
 * Dependency-free SVG chart used by both the public page renderer and the home
 * modules. Numbers come from the validated page schema, so no user HTML is ever
 * injected here.
 */
export function SchemaChart({
  chartType,
  data,
  unit,
}: {
  chartType: SchemaChartType;
  data: SchemaChartPoint[];
  unit?: string;
}) {
  const points = data.length > 0 ? data : [{ label: '—', value: 0 }];
  const summary = points.map((point) => `${point.label} ${formatValue(point.value)}${unit ?? ''}`).join('，');

  if (chartType === 'pie') {
    const total = points.reduce((sum, point) => sum + Math.max(0, point.value), 0);
    const height = Math.max(176, 24 + points.length * 16);
    const radius = Math.min(70, (height - 24) / 2);
    const cx = 76;
    const cy = height / 2;
    const inner = radius * 0.6;
    let angle = -Math.PI / 2;
    const single = points.length === 1;
    return (
      <figure className={styles.chart}>
        <svg
          aria-label={summary}
          className={styles.svg}
          role="img"
          viewBox={`0 0 400 ${height}`}
        >
          {single ? (
            <circle
              cx={cx}
              cy={cy}
              fill="none"
              r={(radius + inner) / 2}
              stroke={PALETTE[0]}
              strokeWidth={radius - inner}
            />
          ) : (
            points.map((point, index) => {
              const share = total > 0 ? Math.max(0, point.value) / total : 0;
              const start = angle;
              const end = angle + share * Math.PI * 2;
              angle = end;
              if (share <= 0) return null;
              return (
                <path
                  d={donutSegment(cx, cy, radius, inner, start, end)}
                  fill={PALETTE[index % PALETTE.length]}
                  key={`${point.label}-${index}`}
                />
              );
            })
          )}
          {points.map((point, index) => {
            const share = total > 0 ? Math.max(0, point.value) / total : 0;
            const y = cy - (points.length * 16) / 2 + index * 16 + 11;
            return (
              <g key={`legend-${point.label}-${index}`}>
                <rect
                  fill={PALETTE[index % PALETTE.length]}
                  height={8}
                  rx={2}
                  width={8}
                  x={158}
                  y={y - 8}
                />
                <text className={styles.legend} x={172} y={y}>
                  {shortLabel(point.label)}
                </text>
                <text className={styles.legendValue} textAnchor="end" x={392} y={y}>
                  {Math.round(share * 100)}%
                </text>
              </g>
            );
          })}
        </svg>
      </figure>
    );
  }

  const max = Math.max(...points.map((point) => point.value), 1);
  const slot = (WIDTH - PAD_X * 2) / points.length;
  const barWidth = Math.min(64, slot * 0.5);
  const linePoints = points.map((point, index) => ({
    x: PAD_X + index * slot + slot / 2,
    y: PAD_TOP + PLOT_HEIGHT - (point.value / max) * PLOT_HEIGHT,
  }));

  return (
    <figure className={styles.chart}>
      <svg aria-label={summary} className={styles.svg} role="img" viewBox={`0 0 ${WIDTH} ${HEIGHT}`}>
        {[0, 0.25, 0.5, 0.75].map((step) => (
          <line
            className={styles.grid}
            key={step}
            x1={PAD_X}
            x2={WIDTH - PAD_X}
            y1={PAD_TOP + PLOT_HEIGHT * step}
            y2={PAD_TOP + PLOT_HEIGHT * step}
          />
        ))}

        {chartType === 'bar'
          ? points.map((point, index) => {
              const height = Math.max(point.value > 0 ? 2 : 0, (point.value / max) * PLOT_HEIGHT);
              const x = PAD_X + index * slot + (slot - barWidth) / 2;
              const y = PAD_TOP + PLOT_HEIGHT - height;
              return (
                <g key={`${point.label}-${index}`}>
                  <rect
                    fill={PALETTE[0]}
                    height={height}
                    rx={3}
                    width={barWidth}
                    x={x}
                    y={y}
                  />
                  <text className={styles.value} textAnchor="middle" x={x + barWidth / 2} y={y - 7}>
                    {formatValue(point.value)}
                    {unit ?? ''}
                  </text>
                </g>
              );
            })
          : (
              <>
                <polyline
                  className={styles.line}
                  points={linePoints.map((point) => `${point.x},${point.y}`).join(' ')}
                />
                {linePoints.map((point, index) => (
                  <g key={`${points[index]?.label ?? index}-${index}`}>
                    <circle className={styles.dot} cx={point.x} cy={point.y} r={3.4} />
                    <text className={styles.value} textAnchor="middle" x={point.x} y={point.y - 10}>
                      {formatValue(points[index]?.value ?? 0)}
                      {unit ?? ''}
                    </text>
                  </g>
                ))}
              </>
            )}

        <line
          className={styles.axis}
          x1={PAD_X}
          x2={WIDTH - PAD_X}
          y1={PAD_TOP + PLOT_HEIGHT}
          y2={PAD_TOP + PLOT_HEIGHT}
        />

        {points.map((point, index) => (
          <text
            className={styles.label}
            key={`label-${point.label}-${index}`}
            textAnchor="middle"
            x={PAD_X + index * slot + slot / 2}
            y={PAD_TOP + PLOT_HEIGHT + 20}
          >
            {shortLabel(point.label)}
          </text>
        ))}
      </svg>
    </figure>
  );
}
