import { useQueries, useQuery } from '@tanstack/react-query';
import { formatAmount } from '@fairpass/shared';
import { relayer } from '../lib/client';
import { dayLabel, dayStart, isPlainEvent, timeLabel, venuePath, venuesFrom, type Venue } from '../lib/venues';
import { KIND_CLASS } from '../components/Venue';
import { useLang, useT } from '../i18n';
import { previewPayout, releasePayout } from '../lib/actions';
import { useEventsOf, useNow, type EventData } from '../lib/data';
import { fmtDateTime, fmtDay } from '../lib/format';
import { href } from '../lib/router';
import { useWallet } from '../lib/wallet';
import { ErrorNote, useMode, useRun, Working } from '../components/Flow';
import { useConnectSheet } from '../components/Wallet';

type Group = 'live' | 'ready' | 'upcoming' | 'past';

export default function Org() {
  const t = useT();
  const now = useNow();
  const { address, isConnected } = useWallet();
  const q = useEventsOf(address);
  const connect = useConnectSheet();
  const everything = q.data ?? [];
  // Venue time slots are grouped per venue below; the rows here are plain events.
  const evs = everything.filter(isPlainEvent);
  const venues = venuesFrom(everything);
  // Which ended events can pay out right now (a free read per event).
  const payouts = useQueries({
    queries: evs.map((e) => ({
      queryKey: ['previewPayout', e.id.toString()],
      queryFn: () => previewPayout(e.id),
      enabled: !e.free && !e.status.paidOut && !e.status.cancelled && now > e.schedule.end,
    })),
  });
  const groupOf = (e: EventData, i: number): Group => {
    const ready = payouts[i]?.data;
    if (ready && (ready[0] || ready[1])) return 'ready';
    if (e.status.cancelled || now > e.schedule.end) return 'past';
    // doors open now, or open within the day
    if (now >= e.schedule.doorsOpen - 86_400) return 'live';
    return 'upcoming';
  };
  const grouped: Record<Group, EventData[]> = { live: [], ready: [], upcoming: [], past: [] };
  evs.forEach((e, i) => grouped[groupOf(e, i)].push(e));
  grouped.live.sort((a, b) => a.schedule.doorsOpen - b.schedule.doorsOpen);
  grouped.upcoming.sort((a, b) => a.schedule.start - b.schedule.start);
  grouped.past.sort((a, b) => b.schedule.start - a.schedule.start);
  const titles: Record<Group, string> = {
    live: t('Today', '今天'),
    ready: t('Ready to pay out', '可以结算'),
    upcoming: t('Upcoming', '即将开始'),
    past: t('Past', '已结束'),
  };

  return (
    <div className="wrap">
      <div className="page-head spread" style={{ alignItems: 'end' }}>
        <div>
          <h1>{t('Your events', '你的活动')}</h1>
          <p>{t('What needs you first: today’s doors, then payouts, then what’s coming up. Read live from X Layer.', '最需要你处理的排在前面：今天的入场，然后是结算，再是即将开始的活动。数据实时读取自 X Layer。')}</p>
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
      ) : !evs.length && !venues.length ? (
        <div className="empty">
          <p>{t('You have not created an event with this wallet yet.', '你还没有用这个钱包创建过活动。')}</p>
          <a className="btn btn--primary" href={href('/create')}>
            {t('Create your first event', '创建你的第一场活动')}
          </a>
        </div>
      ) : (
        <>
        {venues.length > 0 && <VenuesSection venues={venues} />}
        {(['live', 'ready', 'upcoming', 'past'] as Group[])
          .filter((g) => grouped[g].length)
          .map((g) => (
            <section key={g} className="orgsection" aria-labelledby={`org-${g}`}>
              <h2 id={`org-${g}`}>{titles[g]}</h2>
              <div className="stack" style={{ ['--gap' as string]: '0.75rem' }}>
                {grouped[g].map((e) => (
                  <OrgRow key={e.id.toString()} ev={e} group={g} />
                ))}
              </div>
            </section>
          ))}
        </>
      )}
    </div>
  );
}

/** Restaurants, courts and screens: bookings, today's slots (with a scanner each), payouts and bills. */
function VenuesSection({ venues }: { venues: Venue[] }) {
  const t = useT();
  const { address } = useWallet();
  const bills = useQuery({
    queryKey: ['billsTo', address],
    enabled: !!address,
    refetchInterval: 15_000,
    queryFn: () => relayer.bills({ to: address! }),
  });
  return (
    <section className="orgsection" aria-labelledby="org-venues">
      <div className="spread">
        <h2 id="org-venues">{t('Your venues', '你的场地')}</h2>
        <a className="btn btn--sm" href={href('/list/dining')}>
          {t('Add times', '添加时段')}
        </a>
      </div>
      <div className="stack" style={{ ['--gap' as string]: '0.75rem' }}>
        {venues.map((v) => (
          <VenueRow key={v.key} v={v} billsIn={(bills.data ?? []).filter((b) => b.venue === v.place.id)} />
        ))}
      </div>
    </section>
  );
}

function VenueRow({ v, billsIn }: { v: Venue; billsIn: { value: string; at: number }[] }) {
  const t = useT();
  const { lang } = useLang();
  const now = useNow();
  const [mode] = useMode();
  const { ctx } = useWallet();
  const run = useRun();
  const upcoming = v.slots.filter((s) => !s.status.cancelled && s.schedule.end > now);
  const today = upcoming.filter((s) => s.schedule.doorsOpen - 86_400 <= now);
  const booked = upcoming.reduce((n, s) => n + s.status.sold, 0);
  const escrow = v.slots.reduce((n, s) => n + s.status.escrow, 0n);
  // Slots past their payout hold with money still held (venue presets have no attendance rule).
  const ready = v.slots.filter((s) => !s.status.paidOut && !s.status.cancelled && s.status.escrow > 0n && now >= s.schedule.end + s.rules.holdSecs);
  const symbol = v.slots[0]?.symbol ?? '';
  const billSum = billsIn.reduce((n, b) => n + BigInt(b.value), 0n);
  const releaseAll = () =>
    run.run(
      async () => {
        const c = mode === 'direct' ? await ctx() : null;
        let last;
        for (const s of ready) last = await releasePayout(c, s.id, mode);
        return last;
      },
      { toast: t('Payouts released', '已结算'), tx: (r) => r?.txHash },
    );
  return (
    <article className="panel">
      <div className="spread">
        <div>
          <h3 style={{ fontSize: 'var(--fs-xl)' }}>
            <a href={href(venuePath(v))}>{v.place.name}</a>
          </h3>
          <p className="small muted">
            <span className={`pill ${KIND_CLASS[v.kind]}`} style={{ background: 'var(--stub-bg)', color: 'var(--ink-fixed)' }}>
              {v.kind === 'dining' ? t('Restaurant', '餐厅') : v.kind === 'play' ? t('Courts', '球场') : t('Screen', '影厅')}
            </span>{' '}
            {[v.place.area, v.city].filter(Boolean).join(', ')}
          </p>
        </div>
      </div>
      <dl className="inlinestats">
        <div>
          <dt>{t('upcoming slots', '待开始时段')}</dt>
          <dd>{upcoming.length}</dd>
        </div>
        <div>
          <dt>{t('booked', '已预订')}</dt>
          <dd>{booked}</dd>
        </div>
        <div>
          <dt>{t(`${symbol} held`, `${symbol} 托管中`)}</dt>
          <dd>{formatAmount(escrow)}</dd>
        </div>
        {billsIn.length > 0 && (
          <div>
            <dt>{t(`bills paid (${symbol})`, `已付账单（${symbol}）`)}</dt>
            <dd>{formatAmount(billSum)}</dd>
          </div>
        )}
      </dl>
      {today.length > 0 && (
        <div className="stack" style={{ marginTop: '0.75rem', ['--gap' as string]: '0.4rem' }}>
          <b className="small">{t('Today and tomorrow', '今天和明天')}</b>
          <div className="row" style={{ gap: '0.4rem' }}>
            {today.slice(0, 12).map((s) => (
              <a key={s.id.toString()} className="btn btn--sm" href={href(`/scan/${s.id}`)} title={t('Open the door scanner for this time', '打开这个时段的检票')}>
                {dayStart(s.schedule.start) === dayStart(now) ? '' : `${dayLabel(dayStart(s.schedule.start), now, lang)} `}
                {timeLabel(s.schedule.start, lang)} · {s.status.sold}/{s.rules.capacity}
              </a>
            ))}
          </div>
          <p className="xs muted">{t('Tap a time to scan guests in for it.', '点一个时段，为该时段的客人检票。')}</p>
        </div>
      )}
      {ready.length > 0 && (
        <div className="stack" style={{ marginTop: '0.75rem', ['--gap' as string]: '0.5rem' }}>
          <button className="btn btn--primary" disabled={run.busy} onClick={releaseAll}>
            {t(`Release ${ready.length} payout${ready.length === 1 ? '' : 's'}`, `释放 ${ready.length} 笔结算`)}
          </button>
          {run.busy && <Working />}
          <ErrorNote text={run.error} />
        </div>
      )}
      <div className="row" style={{ marginTop: '0.75rem' }}>
        <a className="btn btn--ink btn--sm" href={href(venuePath(v))}>
          {t('Venue page', '场地页面')}
        </a>
        {v.kind === 'dining' && (
          <a className="btn btn--sm" href={href(`/pay/${v.organizer}/${v.place.id}`)}>
            {t('Bill payment page', '买单页面')}
          </a>
        )}
      </div>
    </article>
  );
}

function OrgRow({ ev, group }: { ev: EventData; group: Group }) {
  const t = useT();
  const { lang } = useLang();
  const now = useNow();
  const s = ev.status;
  const payAt = ev.schedule.end + ev.rules.holdSecs;
  const state = s.cancelled
    ? { cls: 'pill pill--stop', text: t('Cancelled', '已取消') }
    : s.paidOut
      ? { cls: 'pill pill--go', text: t('Paid out', '已结算') }
      : group === 'ready'
        ? { cls: 'pill pill--go', text: t('Payout ready', '可以结算') }
        : now > ev.schedule.end
          ? ev.free
            ? { cls: 'pill', text: t('Ended', '已结束') }
            : { cls: 'pill', text: t(`Ended · pays out ${fmtDay(payAt, lang)}`, `已结束 · ${fmtDay(payAt, lang)} 结算`) }
          : now >= ev.schedule.doorsOpen
            ? { cls: 'pill pill--pink', text: t('Doors open', '正在入场') }
            : group === 'live'
              ? { cls: 'pill pill--sun', text: t('Doors open today', '今天开门') }
              : { cls: 'pill', text: t('Upcoming', '即将开始') };
  return (
    <article className={group === 'ready' ? 'panel panel--ready' : 'panel'}>
      <div className="spread">
        <div>
          <h3 style={{ fontSize: 'var(--fs-xl)' }}>
            <a href={href(`/org/${ev.id}`)}>{ev.title}</a>
          </h3>
          <p className="small muted">{fmtDateTime(ev.schedule.start, lang)}</p>
        </div>
        <span className={state.cls}>{state.text}</span>
      </div>
      <dl className="inlinestats">
        <div>
          <dt>{t('sold', '已售')}</dt>
          <dd>
            {s.sold}/{ev.rules.capacity}
          </dd>
        </div>
        <div>
          <dt>{t('checked in', '已入场')}</dt>
          <dd>{s.checkedIn}</dd>
        </div>
        {!ev.free && (
          <div>
            <dt>{t(`${ev.symbol} in escrow`, `${ev.symbol} 托管中`)}</dt>
            <dd>{formatAmount(s.escrow)}</dd>
          </div>
        )}
        {s.refunded > 0 && (
          <div>
            <dt>{t('refunded', '已退款')}</dt>
            <dd>{s.refunded}</dd>
          </div>
        )}
      </dl>
      {group === 'ready' && <InlinePayout ev={ev} />}
      <div className="row" style={{ marginTop: '0.75rem' }}>
        {group === 'live' && !s.cancelled && (
          <a className="btn btn--ink btn--sm" href={href(`/scan/${ev.id}`)}>
            {t('Open the door scanner', '打开检票')}
          </a>
        )}
        <a className={group === 'live' ? 'btn btn--sm' : 'btn btn--ink btn--sm'} href={href(`/org/${ev.id}`)}>
          {t('Manage', '管理')}
        </a>
        {group !== 'live' && group !== 'past' && (
          <a className="btn btn--sm" href={href(`/scan/${ev.id}`)}>
            {t('Door scanner', '检票')}
          </a>
        )}
        <a className="btn btn--sm" href={href(`/e/${ev.id}`)}>
          {t('Event page', '活动页面')}
        </a>
      </div>
    </article>
  );
}

/** Release a payout without leaving the dashboard. Anyone may trigger it; it always goes to the organizer. */
function InlinePayout({ ev }: { ev: EventData }) {
  const t = useT();
  const { ctx } = useWallet();
  const [mode] = useMode();
  const run = useRun();
  return (
    <div className="stack" style={{ marginTop: '0.75rem', ['--gap' as string]: '0.5rem' }}>
      <button
        className="btn btn--primary"
        disabled={run.busy}
        onClick={() =>
          run.run(
            async () => {
              const [r, p] = await previewPayout(ev.id);
              if (!r && !p) throw new Error(t('The payout is not ready yet.', '还不能结算。'));
              return releasePayout(mode === 'direct' ? await ctx() : null, ev.id, mode);
            },
            { toast: t('Payout released', '已结算'), tx: (r) => r.txHash },
          )
        }
      >
        {t('Release payout', '释放结算')}
      </button>
      {run.busy && <Working />}
      <ErrorNote text={run.error} />
    </div>
  );
}
