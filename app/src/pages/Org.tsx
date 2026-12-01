import { formatAmount } from '@fairpass/shared';
import { useLang, useT } from '../i18n';
import { useEventsOf, useNow, type EventData } from '../lib/data';
import { fmtDateTime } from '../lib/format';
import { href } from '../lib/router';
import { useWallet } from '../lib/wallet';
import { useConnectSheet } from '../components/Wallet';

export default function Org() {
  const t = useT();
  const { address, isConnected } = useWallet();
  const q = useEventsOf(address);
  const connect = useConnectSheet();
  return (
    <div className="wrap">
      <div className="page-head spread" style={{ alignItems: 'end' }}>
        <div>
          <h1>{t('Your events', '你的活动')}</h1>
          <p>{t('Sales, check-ins, escrow and payouts. Everything here is read live from X Layer.', '销售、入场、托管和结算。这里的一切都实时读取自 X Layer。')}</p>
        </div>
        <a className="btn btn--primary" href={href('/create')}>
          {t('Create an event', '创建活动')}
        </a>
      </div>
      {!isConnected ? (
        <div className="empty">
          <p>{t('Connect the wallet you organize with.', '连接你用来办活动的钱包。')}</p>
          <button className="btn btn--primary" onClick={connect.open}>
            {t('Connect a wallet', '连接钱包')}
          </button>
          {connect.sheet}
        </div>
      ) : q.isLoading ? (
        <div className="skeleton" />
      ) : !q.data?.length ? (
        <div className="empty">
          <p>{t('You have not created an event with this wallet yet.', '你还没有用这个钱包创建过活动。')}</p>
          <a className="btn btn--primary" href={href('/create')}>
            {t('Create your first event', '创建你的第一场活动')}
          </a>
        </div>
      ) : (
        <div className="stack">
          {q.data.map((e) => (
            <OrgRow key={e.id.toString()} ev={e} />
          ))}
        </div>
      )}
    </div>
  );
}

function OrgRow({ ev }: { ev: EventData }) {
  const t = useT();
  const { lang } = useLang();
  const now = useNow();
  const s = ev.status;
  const state = s.cancelled
    ? { cls: 'pill pill--stop', text: t('Cancelled', '已取消') }
    : s.paidOut
      ? { cls: 'pill pill--go', text: t('Paid out', '已结算') }
      : now > ev.schedule.end
        ? { cls: 'pill pill--sun', text: t('Ended: payout pending', '已结束：待结算') }
        : now >= ev.schedule.doorsOpen
          ? { cls: 'pill pill--pink', text: t('Doors open', '正在入场') }
          : { cls: 'pill', text: t('Upcoming', '即将开始') };
  return (
    <article className="panel">
      <div className="spread">
        <div>
          <h2 style={{ fontSize: 'var(--fs-xl)' }}>
            <a href={href(`/org/${ev.id}`)}>{ev.title}</a>
          </h2>
          <p className="small muted">{fmtDateTime(ev.schedule.start, lang)}</p>
        </div>
        <span className={state.cls}>{state.text}</span>
      </div>
      <div className="statrow" style={{ marginTop: '0.9rem' }}>
        <div>
          <b>
            {s.sold}/{ev.rules.capacity}
          </b>
          <span>{t('sold', '已售')}</span>
        </div>
        <div>
          <b>{s.checkedIn}</b>
          <span>{t('checked in', '已入场')}</span>
        </div>
        <div>
          <b>{ev.free ? '–' : formatAmount(s.escrow)}</b>
          <span>{ev.free ? t('free event', '免费活动') : t(`${ev.symbol} in escrow`, `${ev.symbol} 托管中`)}</span>
        </div>
        <div>
          <b>{s.refunded}</b>
          <span>{t('refunded', '已退款')}</span>
        </div>
      </div>
      <div className="row" style={{ marginTop: '0.9rem' }}>
        <a className="btn btn--ink btn--sm" href={href(`/org/${ev.id}`)}>
          {t('Manage', '管理')}
        </a>
        <a className="btn btn--sm" href={href(`/scan/${ev.id}`)}>
          {t('Door scanner', '检票')}
        </a>
        <a className="btn btn--sm" href={href(`/e/${ev.id}`)}>
          {t('Event page', '活动页面')}
        </a>
      </div>
    </article>
  );
}
