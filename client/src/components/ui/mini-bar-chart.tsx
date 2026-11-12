import { clsx } from 'clsx';
import type { BadgeTone } from './badge';

export interface MiniBarChartDatum {
  label: string;
  count: number;
  tone?: BadgeTone;
}

const TONE_BAR_CLASSES: Record<BadgeTone, string> = {
  neutral: 'bg-neutral-400',
  success: 'bg-success-500',
  warning: 'bg-warning-500',
  danger: 'bg-danger-500',
  info: 'bg-info-500',
};

// A small hand-rolled breakdown visual, not a charting library — this is the only place in the
// app that needs anything chart-shaped, and a handful of horizontal bars is simpler to hand-roll
// (and far lighter) than pulling in and learning a whole dependency for.
export function MiniBarChart({ data }: { data: MiniBarChartDatum[] }) {
  const max = Math.max(1, ...data.map((d) => d.count));
  return (
    <div className="space-y-1.5">
      {data.map((d) => (
        <div key={d.label} className="flex items-center gap-2 text-xs">
          <span className="w-16 shrink-0 text-neutral-500">{d.label}</span>
          <div className="h-2 flex-1 overflow-hidden rounded-full bg-neutral-100">
            <div
              className={clsx('h-full rounded-full', TONE_BAR_CLASSES[d.tone ?? 'neutral'])}
              style={{ width: d.count === 0 ? '0%' : `${Math.max(6, (d.count / max) * 100)}%` }}
            />
          </div>
          <span className="w-4 shrink-0 text-right font-medium tabular-nums text-neutral-700">{d.count}</span>
        </div>
      ))}
    </div>
  );
}
