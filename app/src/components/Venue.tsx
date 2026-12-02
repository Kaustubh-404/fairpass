import { formatAmount, type FilmInfo } from '@fairpass/shared';
import { useLang, useT } from '../i18n';
import type { EventData } from '../lib/data';
import { href } from '../lib/router';
import {
  dayLabel,
  dayStart,
  daysOf,
  isBookable,
  nextOpen,
  slotLeft,
  timeLabel,
  venuePath,
  type Film,
  type Venue,
} from '../lib/venues';

export const KIND_CLASS = { dining: 'cat-dining', play: 'cat-play', movie: 'cat-movie' } as const;

/** A restaurant or court in a list: a ticket whose stub shows the next open time. */
export function VenueCard({ v, now }: { v: Venue; now: number }) {
  const t = useT();
  const { lang } = useLang();
  const open = nextOpen(v.slots, now, 4);
  const first = open[0];
  const price = first ?? v.slots[v.slots.length - 1];
  return (
    <a className={`ticket ${KIND_CLASS[v.kind]}`} href={href(venuePath(v))}>
      <div className="ticket__body">
        <div className="ticket__title">{v.place.name}</div>
        <div className="ticket__meta">{[v.place.area, v.city].filter(Boolean).join(', ')}</div>
        {!!v.place.tags?.length && <div className="ticket__meta">{v.place.tags.join(' · ')}</div>}
        <div className="row" style={{ gap: '0.4rem', marginTop: '0.35rem' }}>
          {v.kind === 'dining' && v.place.costForTwo ? (
            <span className="pill num">{t(`${v.place.costForTwo} for two`, `两人约 ${v.place.costForTwo}`)}</span>
          ) : null}
          {price && (
            <span className="pill pill--ink num">
              {v.kind === 'dining'
                ? t(`Deposit ${formatAmount(price.price)}`, `押金 ${formatAmount(price.price)}`)
                : `${formatAmount(price.price)} ${price.symbol}`}
            </span>
          )}
          {open.length ? (
            <span className="pill pill--go">{t(`${open.length}${open.length === 4 ? '+' : ''} open`, `${open.length}${open.length === 4 ? '+' : ''} 个空位`)}</span>
          ) : (
            <span className="pill">{t('No open times', '暂无空位')}</span>
          )}
        </div>
      </div>
      <div className="ticket__stub" aria-hidden="true">
        {first ? (
          <>
            <span className="stub__small">{dayLabel(dayStart(first.schedule.start), now, lang)}</span>
            <span className="stub__big num">{timeLabel(first.schedule.start, lang)}</span>
            <span className="stub__small">{t('next', '最近')}</span>
          </>
        ) : (
          <span className="stub__mid">{t('Full', '已满')}</span>
        )}
      </div>
    </a>
  );
}

/** A typographic poster: sample films have no artwork, only their title set large. */
export function FilmPoster({ film, size = 'md' }: { film: FilmInfo; size?: 'md' | 'lg' }) {
  const t = useT();
  return (
    <div className={`filmposter filmposter--${size}`} aria-hidden="true">
      <span className="filmposter__title">{film.title}</span>
      <span className="filmposter__meta">
        {[film.cert, film.lang, film.format].filter(Boolean).join(' · ')}
      </span>
      {film.sample && <span className="filmposter__sample">{t('Sample', '示例')}</span>}
    </div>
  );
}

export function FilmCard({ f, now }: { f: Film; now: number }) {
  const t = useT();
  const { lang } = useLang();
  const open = nextOpen(f.shows, now, 99);
  const first = open[0];
  return (
    <a className="filmcard" href={href(`/movies/${f.film.id}`)}>
      <FilmPoster film={f.film} />
      <div className="filmcard__body">
        <div className="filmcard__title">{f.film.title}</div>
        <div className="xs muted">{[f.film.genre, f.film.mins ? t(`${f.film.mins} min`, `${f.film.mins} 分钟`) : ''].filter(Boolean).join(' · ')}</div>
        <div className="xs">
          {first
            ? t(`${open.length} show${open.length === 1 ? '' : 's'} · next ${dayLabel(dayStart(first.schedule.start), now, lang)} ${timeLabel(first.schedule.start, lang)}`, `${open.length} 场 · 最近 ${dayLabel(dayStart(first.schedule.start), now, lang)} ${timeLabel(first.schedule.start, lang)}`)
            : t('No shows on sale', '暂无在售场次')}
        </div>
      </div>
    </a>
  );
}

/** Day chips plus time buttons. Times that can't be booked stay visible but disabled. */
export function SlotPicker({
  slots,
  now,
  day,
  onDay,
  selected,
  onSelect,
  unit,
}: {
  slots: EventData[];
  now: number;
  day: number | undefined;
  onDay: (d: number) => void;
  selected: bigint | undefined;
  onSelect: (id: bigint) => void;
  unit: { one: string; many: string; zhUnit: string };
}) {
  const t = useT();
  const { lang } = useLang();
  const days = daysOf(slots).slice(0, 14);
  const current = day ?? days[0];
  const times = slots.filter((s) => dayStart(s.schedule.start) === current);
  if (!slots.length) return <p className="muted">{t('No times on sale right now.', '目前没有可订的时间。')}</p>;
  return (
    <div className="stack" style={{ ['--gap' as string]: '0.9rem' }}>
      <div className="seg seg--scroll" role="group" aria-label={t('Day', '日期')}>
        {days.map((d) => (
          <button key={d} type="button" aria-pressed={d === current} onClick={() => onDay(d)}>
            {dayLabel(d, now, lang)}
          </button>
        ))}
      </div>
      <div className="slots" role="group" aria-label={t('Time', '时间')}>
        {times.map((s) => {
          const left = slotLeft(s);
          const ok = isBookable(s, now) && left > 0;
          const why = s.status.cancelled
            ? t('Cancelled', '已取消')
            : left === 0
              ? t('Full', '已满')
              : now > s.schedule.saleEnd
                ? t('Closed', '已截止')
                : now < s.schedule.saleStart
                  ? t('Soon', '即将开放')
                  : '';
          return (
            <button
              key={s.id.toString()}
              type="button"
              className="slot"
              aria-pressed={selected === s.id}
              disabled={!ok}
              onClick={() => onSelect(s.id)}
            >
              <span className="slot__time num">{timeLabel(s.schedule.start, lang)}</span>
              <span className="slot__left">
                {ok ? (lang === 'zh' ? `剩 ${left} ${unit.zhUnit}` : `${left} ${left === 1 ? unit.one : unit.many}`) : why}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
