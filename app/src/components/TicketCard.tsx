import type { EventData, TicketData } from '../lib/data';
import { ticketStatus } from '../lib/data';
import { fmtDateTime } from '../lib/format';
import { href } from '../lib/router';
import { useLang, useT } from '../i18n';
import { formatAmount } from '@fairpass/shared';

export function useStatusLabel() {
  const t = useT();
  return (s: ReturnType<typeof ticketStatus>) =>
    ({
      valid: { text: t('Valid', '有效'), cls: 'pill pill--go' },
      used: { text: t('Used', '已使用'), cls: 'pill' },
      listed: { text: t('Listed for resale', '转售中'), cls: 'pill pill--sun' },
      cancelled: { text: t('Event cancelled', '活动已取消'), cls: 'pill pill--stop' },
    })[s];
}

/** One of my tickets: a real-looking ticket with its number on the stub. */
export function TicketCard({ ticket, ev }: { ticket: TicketData; ev: EventData }) {
  const { lang } = useLang();
  const t = useT();
  const label = useStatusLabel()(ticketStatus(ticket, ev));
  const faded = ticket.used || ev.status.cancelled;
  return (
    <a className={`ticket cat-${ev.meta.category ?? 'other'}${faded ? ' ticket--muted' : ''}`} href={href(`/me/${ticket.id}`)}>
      <div className="ticket__body">
        <div className="ticket__title">{ev.title}</div>
        <div className="ticket__meta">{fmtDateTime(ev.schedule.start, lang)}</div>
        <div className="ticket__meta">{ev.meta.online ? t('Online', '线上') : [ev.meta.venue, ev.meta.city].filter(Boolean).join(', ')}</div>
        <div className="row" style={{ gap: '0.4rem', marginTop: '0.3rem' }}>
          <span className={label.cls}>{label.text}</span>
          {ticket.listedPrice > 0n && (
            <span className="pill num">
              {formatAmount(ticket.listedPrice)} {ev.symbol}
            </span>
          )}
        </div>
      </div>
      <div className="ticket__stub">
        <span className="stub__small">{t('Ticket', '票号')}</span>
        <span className="stub__big">{ticket.id.toString()}</span>
        <span className="stub__small">{t('Admit one', '一人入场')}</span>
      </div>
    </a>
  );
}
