import { useQuery } from '@tanstack/react-query';
import { seatGrid, seatLabels } from '@fairpass/shared';
import { useT } from '../i18n';
import { relayer } from '../lib/client';

/** Seats a screening has taken, from the relayer's seat map. Undefined while unknown. */
export function useTakenSeats(eventId: bigint | undefined, enabled = true) {
  return useQuery({
    queryKey: ['seats', eventId?.toString()],
    enabled: enabled && eventId !== undefined,
    refetchInterval: 10_000,
    queryFn: () => relayer.seats(eventId!),
  });
}

/** Pick seats on a simple screen map. Taken seats are greyed out; up to `max` can be picked. */
export function SeatMap({
  capacity,
  taken,
  picked,
  onChange,
  max,
}: {
  capacity: number;
  taken: string[];
  picked: string[];
  onChange: (seats: string[]) => void;
  max: number;
}) {
  const t = useT();
  const { cols } = seatGrid(capacity);
  const labels = seatLabels(capacity);
  const takenSet = new Set(taken);
  const rows: string[][] = [];
  for (let i = 0; i < labels.length; i += cols) rows.push(labels.slice(i, i + cols));
  const toggle = (s: string) => {
    if (picked.includes(s)) onChange(picked.filter((x) => x !== s));
    else if (picked.length < max) onChange([...picked, s].sort());
  };
  return (
    <div className="seatmap">
      <div className="seatmap__screen" aria-hidden="true">
        {t('Screen this way', '银幕方向')}
      </div>
      <div className="seatmap__rows" role="group" aria-label={t('Seats', '座位')} style={{ ['--cols' as string]: cols }}>
        {rows.map((r) => (
          <div className="seatmap__row" key={r[0]}>
            <span className="seatmap__label" aria-hidden="true">
              {r[0][0]}
            </span>
            {r.map((s) => {
              const isTaken = takenSet.has(s);
              const on = picked.includes(s);
              return (
                <button
                  key={s}
                  type="button"
                  className="seat"
                  aria-pressed={on}
                  disabled={isTaken || (!on && picked.length >= max)}
                  aria-label={isTaken ? t(`${s}, taken`, `${s}，已售`) : s}
                  onClick={() => toggle(s)}
                >
                  {s.slice(1)}
                </button>
              );
            })}
          </div>
        ))}
      </div>
      <div className="seatmap__key xs muted" aria-hidden="true">
        <span>
          <i className="seat seat--key" /> {t('Free', '可选')}
        </span>
        <span>
          <i className="seat seat--key" data-on /> {t('Yours', '已选')}
        </span>
        <span>
          <i className="seat seat--key" data-taken /> {t('Taken', '已售')}
        </span>
      </div>
    </div>
  );
}
