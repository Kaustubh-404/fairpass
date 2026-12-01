import { formatAmount } from '@fairpass/shared';
import type { EventData } from '../lib/data';
import { saleState } from '../lib/data';
import { dateParts, fmtDateTime } from '../lib/format';
import { href } from '../lib/router';
import { useLang, useT } from '../i18n';

/** An event in a list, drawn as a ticket: details on the body, date on the tear-off stub. */
export function EventTicket({ ev, now }: { ev: EventData; now: number }) {
  const { lang } = useLang();
  const t = useT();
  const d = dateParts(ev.schedule.start, lang);
  const left = Math.max(0, ev.rules.capacity - ev.status.sold);
  const st = saleState(ev, now);
  const past = now > ev.schedule.end;
  const place = ev.meta.online ? t('Online', '线上') : [ev.meta.venue, ev.meta.city].filter(Boolean).join(', ');
  return (
    <a className={`ticket cat-${ev.meta.category ?? 'other'}${past || ev.status.cancelled ? ' ticket--muted' : ''}`} href={href(`/e/${ev.id}`)}>
      <div className="ticket__body">
        <div className="ticket__title">{ev.title}</div>
        <div className="ticket__meta">{fmtDateTime(ev.schedule.start, lang)}</div>
        {place && <div className="ticket__meta">{place}</div>}
        <div className="row" style={{ gap: '0.4rem', marginTop: '0.35rem' }}>
          <span className="pill pill--ink num">{ev.free ? t('Free', '免费') : `${formatAmount(ev.price)} ${ev.symbol}`}</span>
          {ev.status.cancelled ? (
            <span className="pill pill--stop">{t('Cancelled', '已取消')}</span>
          ) : past ? (
            <span className="pill">{t('Ended', '已结束')}</span>
          ) : st === 'soldout' ? (
            <span className="pill pill--stop">{t('Sold out', '售罄')}</span>
          ) : st === 'open' ? (
            <span className="pill pill--go num">{t(`${left} left`, `剩 ${left} 张`)}</span>
          ) : st === 'notyet' ? (
            <span className="pill">{t('Sale soon', '即将开售')}</span>
          ) : (
            <span className="pill">{t('Sale closed', '停止售票')}</span>
          )}
          {ev.status.postponeCount > 0 && !ev.status.cancelled && <span className="pill pill--sun">{t('New date', '已改期')}</span>}
        </div>
      </div>
      <div className="ticket__stub" aria-hidden="true">
        <span className="stub__small">{d.weekday}</span>
        <span className="stub__big">{d.day}</span>
        <span className="stub__mid">{d.month}</span>
        <span className="stub__small num">{d.time}</span>
      </div>
    </a>
  );
}
