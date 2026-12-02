import { useQuery } from '@tanstack/react-query';
import { formatAmount } from '@fairpass/shared';
import type { EventData, TicketData } from '../lib/data';
import { useNow } from '../lib/data';
import { previewRefund } from '../lib/actions';
import { doorPassTime, isLive, postponeRefundsOpen, ticketPhase, type TicketPhase } from '../lib/status';
import { fmtDateTime, fmtDay, fmtDayMonth } from '../lib/format';
import { href } from '../lib/router';
import { useLang, useT } from '../i18n';
import { catOf } from '../lib/venues';

export interface Pill {
  text: string;
  cls: string;
}

/** The ticket's status in words, plus whether the Escrow chip would refund it right now. */
export function useTicketStatus(ticket: TicketData, ev: EventData) {
  const t = useT();
  const { lang } = useLang();
  const now = useNow();
  const phase = ticketPhase(ticket, ev, now);
  const refund = useQuery({
    queryKey: ['previewRefund', ticket.id.toString()],
    queryFn: () => previewRefund(ticket.id),
    enabled: !ev.free && !ticket.used,
    staleTime: 15_000,
  });
  const refundOpen = refund.data === true;
  const pills: Pill[] = [];
  const main: Record<TicketPhase, Pill> = {
    upcoming: { text: t('Upcoming', '即将开始'), cls: 'pill pill--go' },
    doors: { text: t('Doors open', '正在入场'), cls: 'pill pill--pink' },
    newdate: { text: t('New date', '已改期'), cls: 'pill pill--sun' },
    listed: { text: t(`Listed · ${formatAmount(ticket.listedPrice)} ${ev.symbol}`, `转售中 · ${formatAmount(ticket.listedPrice)} ${ev.symbol}`), cls: 'pill pill--sun' },
    attended: { text: t('Attended', '已入场'), cls: 'pill pill--go' },
    ended: {
      text:
        !ev.free && refund.data === false
          ? t('Ended · not used · no refund', '已结束 · 未使用 · 不可退款')
          : t('Ended · not used', '已结束 · 未使用'),
      cls: 'pill',
    },
    cancelled: { text: t('Cancelled', '已取消'), cls: 'pill pill--stop' },
  };
  pills.push(main[phase]);
  if (refundOpen && phase !== 'attended') {
    if (phase === 'cancelled') pills.push({ text: t('Refund available', '可退款'), cls: 'pill pill--go' });
    else if (phase === 'newdate' && postponeRefundsOpen(ev, now))
      pills.push({ text: t(`Refund open until ${fmtDay(ev.status.refundWindowEnd, lang)}`, `${fmtDay(ev.status.refundWindowEnd, lang)} 前可退款`), cls: 'pill pill--go' });
    else pills.push({ text: t('Refund open', '可退款'), cls: 'pill pill--go' });
  }
  const tone = phase === 'attended' ? ' ticket--kept' : isLive(phase) ? '' : ' ticket--muted';
  return { phase, pills, refundOpen, refundKnown: refund.data !== undefined, tone, now };
}

/** One of my tickets: a real-looking ticket with its number on the stub. */
export function TicketCard({ ticket, ev }: { ticket: TicketData; ev: EventData }) {
  const { lang } = useLang();
  const t = useT();
  const s = useTicketStatus(ticket, ev);
  const passNow = isLive(s.phase) && doorPassTime(ev, s.now);
  return (
    <article className={`ticket ${catOf(ev)}${s.tone}`}>
      <div className="ticket__body">
        <a className="ticket__title ticket__link" href={href(`/me/${ticket.id}`)}>
          {ev.title}
        </a>
        <div className="ticket__meta">{fmtDateTime(ev.schedule.start, lang)}</div>
        <div className="ticket__meta">{ev.meta.online ? t('Online', '线上') : [ev.meta.venue, ev.meta.city].filter(Boolean).join(', ')}</div>
        <div className="row" style={{ gap: '0.4rem', marginTop: '0.3rem' }}>
          {s.pills.map((p) => (
            <span key={p.text} className={p.cls}>
              {p.text}
            </span>
          ))}
        </div>
        {passNow && (
          <a className="btn btn--ink btn--sm ticket__over" style={{ justifySelf: 'start', marginTop: '0.4rem' }} href={href(`/me/${ticket.id}?pass=1`)}>
            {ev.rules.selfCheckIn ? t('Join now', '立即加入') : t('Show door pass', '显示入场码')}
          </a>
        )}
      </div>
      <div className="ticket__stub" aria-hidden="true">
        {s.phase === 'attended' ? (
          <>
            <span className="stub__small">{t('Admitted', '已入场')}</span>
            <span className="stub__big">{ticket.id.toString()}</span>
            <span className="stub__small">{fmtDayMonth(ev.schedule.start, lang)}</span>
          </>
        ) : (
          <>
            <span className="stub__small">{t('Ticket', '票号')}</span>
            <span className="stub__big">{ticket.id.toString()}</span>
            <span className="stub__small">
              {s.phase === 'cancelled' ? t('Cancelled', '已取消') : s.phase === 'ended' ? t('Not used', '未使用') : t('Admit one', '一人入场')}
            </span>
          </>
        )}
      </div>
    </article>
  );
}
