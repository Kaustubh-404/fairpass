import { useT } from '../i18n';
import { useMyTickets, useNow } from '../lib/data';
import { href } from '../lib/router';
import { useWallet } from '../lib/wallet';
import { TicketCard } from '../components/TicketCard';
import { useConnectSheet } from '../components/Wallet';

export default function MyTickets() {
  const t = useT();
  const now = useNow();
  const { address, isConnected } = useWallet();
  const mine = useMyTickets(address);
  const connect = useConnectSheet();
  const list = mine.data ?? [];
  const upcoming = list.filter((x) => x.event.schedule.end >= now).sort((a, b) => a.event.schedule.start - b.event.schedule.start);
  const past = list.filter((x) => x.event.schedule.end < now).sort((a, b) => b.event.schedule.start - a.event.schedule.start);

  return (
    <div className="wrap">
      <div className="page-head">
        <h1>{t('My tickets', '我的票')}</h1>
        <p>{t('Open a ticket for its door pass, or to sell, give away or refund it.', '打开一张票查看入场码，或转售、赠送、退款。')}</p>
      </div>
      {!isConnected ? (
        <div className="empty">
          <p>{t('Connect the wallet you bought with to see your tickets.', '连接你买票时用的钱包，即可查看门票。')}</p>
          <button className="btn btn--primary" onClick={connect.open}>
            {t('Connect a wallet', '连接钱包')}
          </button>
          {connect.sheet}
        </div>
      ) : mine.isLoading ? (
        <div className="grid grid--2">
          <div className="skeleton" />
          <div className="skeleton" />
        </div>
      ) : list.length === 0 ? (
        <div className="empty">
          <p>{t('No tickets in this wallet yet.', '这个钱包里还没有门票。')}</p>
          <a className="btn btn--primary" href={href('/events')}>
            {t('Find an event', '找活动')}
          </a>
        </div>
      ) : (
        <div className="stack" style={{ ['--gap' as string]: '2rem' }}>
          {upcoming.length > 0 && (
            <section aria-labelledby="up">
              <h2 id="up" style={{ marginBottom: '1rem' }}>
                {t('Upcoming', '即将开始')}
              </h2>
              <div className="grid grid--2">
                {upcoming.map((x) => (
                  <TicketCard key={x.ticket.id.toString()} ticket={x.ticket} ev={x.event} />
                ))}
              </div>
            </section>
          )}
          {past.length > 0 && (
            <section aria-labelledby="past">
              <h2 id="past" style={{ marginBottom: '1rem' }}>
                {t('Past', '已结束')}
              </h2>
              <div className="grid grid--2">
                {past.map((x) => (
                  <TicketCard key={x.ticket.id.toString()} ticket={x.ticket} ev={x.event} />
                ))}
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
