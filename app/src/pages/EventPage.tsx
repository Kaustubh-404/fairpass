import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ATTEND_OPTIONS, describeRules, explorerAddress, fmtDuration, formatAmount, maxResaleCents, parseAmount, type RuleLine } from '@fairpass/shared';
import { zeroAddress } from 'viem';
import { IS_LOCAL } from '../env';
import { useLang, useT } from '../i18n';
import { buyTickets, previewResalePrice, previewSale, type TxResult } from '../lib/actions';
import { fp, publicClient } from '../lib/client';
import { saleState, useCreatedAt, useEvent, useNow, useTokenBalance, type EventData } from '../lib/data';
import { postponeRefundsOpen } from '../lib/status';
import { fmtDateTime, fmtDay, fmtTime, sameAddr, short } from '../lib/format';
import { href, idParam } from '../lib/router';
import { useWallet } from '../lib/wallet';
import { ChipGlyph, type ChipKind } from '../components/Chip';
import { CopyButton } from '../components/Copy';
import { ErrorNote, ModeNote, Presign, TxLink, useMode, useRun, Working } from '../components/Flow';
import { ICal, ICheck, IGlobe, IInfo, ILock, IPin, IUser, IX } from '../components/Icons';
import { Poster } from '../components/Poster';
import { Stamp, verdictOf } from '../components/Stamp';
import { FirstTime, useConnectSheet } from '../components/Wallet';
import { FaucetButton } from '../components/Faucet';

export function EventPage({ id }: { id?: string }) {
  const t = useT();
  const eventId = idParam(id);
  const q = useEvent(eventId);
  if (!eventId || q.isError)
    return (
      <div className="wrap page-head">
        <h1>{t('Event not found', '找不到活动')}</h1>
        <p>{t('There is no event with that number on X Layer.', 'X Layer 上没有这个编号的活动。')}</p>
        <p>
          <a className="btn" href={href('/events')}>
            {t('Browse events', '浏览活动')}
          </a>
        </p>
      </div>
    );
  if (!q.data)
    return (
      <div className="wrap page-head">
        <div className="skeleton" style={{ minHeight: 280 }} />
      </div>
    );
  return <SlotRedirect ev={q.data} />;
}

/** A venue slot (table, court, screening) lives on its venue or film page; plain events render here. */
function SlotRedirect({ ev }: { ev: EventData }) {
  const target =
    ev.meta.kind === 'movie' && ev.meta.film
      ? `/movies/${ev.meta.film.id}?show=${ev.id}`
      : (ev.meta.kind === 'dining' || ev.meta.kind === 'play') && ev.meta.place
        ? `/v/${ev.rules.organizer}/${ev.meta.place.id}?slot=${ev.id}`
        : undefined;
  useEffect(() => {
    if (target) location.replace(href(target));
  }, [target]);
  if (target)
    return (
      <div className="wrap page-head">
        <div className="skeleton" style={{ minHeight: 280 }} />
      </div>
    );
  return <EventView ev={ev} />;
}

function EventView({ ev }: { ev: EventData }) {
  const t = useT();
  useEffect(() => {
    document.title = `${ev.title} · FairPass`;
  }, [ev.title]);
  const { lang } = useLang();
  const now = useNow();
  const { address } = useWallet();
  const isOrganizer = sameAddr(address, ev.rules.organizer);
  const s = ev.schedule;
  const left = Math.max(0, ev.rules.capacity - ev.status.sold);
  const st = saleState(ev, now);
  const refundsOpen = postponeRefundsOpen(ev, now);
  // Phones: whenever the buy panel's main button is out of sight (under the tab bar, or scrolled
  // past), a slim pay bar above the tab bar brings it back.
  const sideRef = useRef<HTMLElement>(null);
  const [ctaInView, setCtaInView] = useState(true);
  useEffect(() => {
    let raf = 0;
    const check = () => {
      raf = 0;
      const cta = sideRef.current?.querySelector('[data-buy-cta]');
      if (!cta) return setCtaInView(true);
      const r = cta.getBoundingClientRect();
      const floor = document.querySelector('.tabbar')?.getBoundingClientRect().top ?? window.innerHeight;
      const ceiling = document.querySelector('.header')?.getBoundingClientRect().bottom ?? 0;
      setCtaInView(r.top < floor - 8 && r.bottom > ceiling);
    };
    const schedule = () => {
      if (!raf) raf = requestAnimationFrame(check);
    };
    check();
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    const timer = setInterval(schedule, 1000);
    return () => {
      window.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
      clearInterval(timer);
      if (raf) cancelAnimationFrame(raf);
    };
  }, []);
  const goToBuy = () => {
    const el = sideRef.current;
    if (!el) return;
    const cta = el.querySelector<HTMLButtonElement>('[data-buy-cta]');
    (cta ?? el).scrollIntoView({ block: 'center' });
    // Focus the pay button when it can be pressed, else the panel heading, so the move is announced.
    const target = cta && !cta.disabled ? cta : el.querySelector<HTMLElement>('h2');
    if (target && target.tagName === 'H2') target.tabIndex = -1;
    target?.focus({ preventScroll: true });
  };

  return (
    <div className="wrap">
      {ev.status.cancelled && (
        <div className="note note--stop" style={{ marginTop: '1rem' }} role="alert">
          {t(
            'This event was cancelled. Every unused ticket can be refunded in full from My tickets.',
            '此活动已取消。所有未使用的票都可以在“我的票”中全额退款。',
          )}
        </div>
      )}
      {!ev.status.cancelled && ev.status.postponeCount > 0 && (
        <div className="note note--warn" style={{ marginTop: '1rem' }} role="status">
          <span>
            {t('New date', '新日期')}: <b>{fmtDateTime(s.start, lang)}</b> ({t('was', '原定')} {fmtDay(s.originalStart, lang)}).{' '}
            {refundsOpen
              ? t(
                  `It moved ${ev.status.delayDays} days, so ticket holders can refund until the new start.`,
                  `延期了 ${ev.status.delayDays} 天，持票人可在新开场前退款。`,
                )
              : t('The delay is under the refund threshold, so tickets stay valid for the new date.', '延期未达到退款门槛，门票对新日期继续有效。')}
          </span>
        </div>
      )}

      <section className="evhead">
        <div className="stack" style={{ ['--gap' as string]: '0.9rem' }}>
          <h1>{ev.title}</h1>
          <div className="evhead__facts">
            <div>
              <ICal />
              <span>
                {fmtDateTime(s.start, lang)} – {fmtTime(s.end, lang)}
                <br />
                <span className="small muted">
                  {t('Doors open', '开门')} {fmtTime(s.doorsOpen, lang)}
                </span>
              </span>
            </div>
            <div>
              {ev.meta.online ? <IGlobe /> : <IPin />}
              <span>{ev.meta.online ? t('Online event', '线上活动') : [ev.meta.venue, ev.meta.city].filter(Boolean).join(', ') || t('Venue to be announced', '场地待定')}</span>
            </div>
            <div>
              <IUser />
              <span className="copyline">
                <span>
                  <span className="muted">{t('Organizer', '主办方')}</span> {ev.meta.organizer && <b>{ev.meta.organizer} </b>}
                  <a href={explorerAddress(ev.rules.organizer)} target="_blank" rel="noreferrer noopener" className={ev.meta.organizer ? 'num small muted' : 'num'}>
                    {short(ev.rules.organizer)}
                  </a>
                </span>
                <CopyButton text={ev.rules.organizer} label={t('Copy the organizer’s address', '复制主办方地址')} />
                {isOrganizer && (
                  <a className="pill pill--pink" href={href(`/org/${ev.id}`)}>
                    {t('Manage your event', '管理你的活动')}
                  </a>
                )}
              </span>
            </div>
          </div>
          <div className="row">
            <span className="pill pill--ink num">{ev.free ? t('Free', '免费') : `${formatAmount(ev.price)} ${ev.symbol}`}</span>
            <span className="pill num">
              {left} / {ev.rules.capacity} {t('left', '张剩余')}
            </span>
            <SaleWindowPill ev={ev} now={now} />
          </div>
        </div>
        <Poster ev={ev} />
      </section>

      <div className="evgrid">
        <aside className="evgrid__side" ref={sideRef} aria-label={ev.free ? t('Get a ticket', '领票') : t('Buy tickets', '购票')}>
          <BuyPanel ev={ev} st={st} />
        </aside>
        <div className="evgrid__main stack" style={{ ['--gap' as string]: '1.25rem' }}>
          {ev.meta.description && (
            <section className="panel" aria-labelledby="about">
              <h2 id="about">{t('About', '简介')}</h2>
              <p className="desc prose">{ev.meta.description}</p>
            </section>
          )}
          <RulesCard ev={ev} />
          <TestRules ev={ev} />
        </div>
      </div>
      {st === 'open' && !ctaInView && (
        <div className="buybar">
          <span className="buybar__price num">
            {ev.free ? t('Free', '免费') : `${formatAmount(ev.price)} ${ev.symbol}`}
            <small>{t(`${left} left`, `剩 ${left} 张`)}</small>
          </span>
          <button className="btn btn--primary" onClick={goToBuy}>
            {ev.free ? t('Get a ticket', '领票') : t('Get tickets', '购票')}
          </button>
        </div>
      )}
    </div>
  );
}

function SaleWindowPill({ ev, now }: { ev: EventData; now: number }) {
  const t = useT();
  const { lang } = useLang();
  const st = saleState(ev, now);
  if (st === 'cancelled') return <span className="pill pill--stop">{t('Cancelled', '已取消')}</span>;
  if (st === 'soldout') return <span className="pill pill--stop">{t('Sold out', '售罄')}</span>;
  if (st === 'notyet')
    return (
      <span className="pill pill--sun">
        {t('On sale from', '开售时间')} {fmtDay(ev.schedule.saleStart, lang)}
      </span>
    );
  if (st === 'ended') return <span className="pill">{t('Sale ended', '已停止售票')}</span>;
  return (
    <span className="pill pill--go">
      {t('On sale until', '售票截至')} {fmtDay(ev.schedule.saleEnd, lang)}
    </span>
  );
}

// ------------------------------------------------------------------ rules

const ORDER: ChipKind[] = ['sale', 'resale', 'escrow', 'door'];

/** The rules in plain words, in the order you meet them: buying, reselling, refunds, the door. */
export function RuleGroups({ lines }: { lines: RuleLine[] }) {
  const ordered = ORDER.flatMap((k) => lines.filter((l) => l.chip === k));
  return (
    <ul className="rules">
      {ordered.map((l) => (
        <li key={l.title}>
          <b>{l.title}</b>
          <span>{l.detail}</span>
        </li>
      ))}
    </ul>
  );
}

/** One line of proof instead of a chip label over every rule. */
export function EnforcedBy() {
  const t = useT();
  return (
    <p className="rules__by">
      <ChipGlyph />
      <span>{t('Enforced by 4 public rule chips', '由 4 个公开的规则芯片执行')}</span>
      <span aria-hidden="true">·</span>
      <a href={href('/verify')}>{t('Verify', '验证')}</a>
    </p>
  );
}

function RulesCard({ ev }: { ev: EventData }) {
  const t = useT();
  const { lang } = useLang();
  const created = useCreatedAt(ev.id);
  const lines = describeRules(ev.rules, ev.symbol || 'USD', lang);
  return (
    <section className="panel" aria-labelledby="rules">
      <h2 id="rules">{t('The rules', '规则')}</h2>
      <EnforcedBy />
      <RuleGroups lines={lines} />
      <div className="lockline">
        <ILock />
        <span>
          {created.data
            ? t(
                `These rules were locked on ${fmtDay(created.data, lang)} and can’t be changed by anyone.`,
                `这些规则于 ${fmtDay(created.data, lang)} 锁定，任何人都无法更改。`,
              )
            : t('These rules were locked when the event was created and can’t be changed by anyone.', '这些规则在活动创建时就已锁定，任何人都无法更改。')}
        </span>
      </div>
    </section>
  );
}

function TestRules({ ev }: { ev: EventData }) {
  const t = useT();
  const { lang } = useLang();
  const maxCents = maxResaleCents(ev.rules.priceCents, ev.rules.capCode);
  const [text, setText] = useState(() => (ev.free ? '5.00' : ((ev.rules.priceCents * 2) / 100).toFixed(2)));
  const price = useMemo(() => {
    try {
      return parseAmount(text);
    } catch {
      return null;
    }
  }, [text]);
  const verdict = useQuery({
    queryKey: ['previewResalePrice', ev.id.toString(), price?.toString()],
    enabled: price !== null,
    queryFn: () => previewResalePrice(ev.id, price!),
  });
  const deadline = ev.schedule.start - ev.rules.resaleCutoff;
  const att = ATTEND_OPTIONS.find((o) => o.code === ev.rules.attendCode);
  const hold = fmtDuration(ev.rules.holdSecs, lang);
  const max = maxCents === null ? null : BigInt(maxCents) * 10_000n;

  return (
    <section className="panel stack" aria-labelledby="test">
      <div>
        <h2 id="test">{t('Test the rules', '测试规则')}</h2>
        <p className="small muted">
          {t('Try a resale price and see whether it would be accepted right now. The answer comes live from the Resale chip, for free.', '试一个转售价格，看看现在能否通过。答案实时来自转售芯片，免费查询。')}
        </p>
      </div>
      <div className="field">
        <label htmlFor="test-price">{t('Resale price', '转售价格')}</label>
        <div className="affix">
          <input id="test-price" className="input num" inputMode="decimal" autoComplete="off" value={text} onChange={(e) => setText(e.target.value)} aria-describedby="test-hint" />
          <span className="affix__tag">{ev.symbol || 'USD'}</span>
        </div>
        <span className="hint" id="test-hint">
          {ev.free
            ? t('Free tickets can never be resold.', '免费票永远不能转售。')
            : maxCents === null
              ? t('Resale is switched off for this event.', '本活动禁止转售。')
              : t(
                  `Locked cap: ${formatAmount(BigInt(maxCents) * 10_000n)} ${ev.symbol}. Resale closes ${fmtDateTime(deadline, lang)}.`,
                  `锁定上限：${formatAmount(BigInt(maxCents) * 10_000n)} ${ev.symbol}。转售截止 ${fmtDateTime(deadline, lang)}。`,
                )}
        </span>
      </div>
      <Stamp
        state={price === null ? 'idle' : verdictOf(verdict)}
        allowed={max !== null ? t(`Allowed · within the ${formatAmount(max)} cap`, `允许 · 在 ${formatAmount(max)} 上限内`) : t('Allowed', '允许')}
        blocked={
          max !== null && price !== null && price > max
            ? t(`Too high · max ${formatAmount(max)}`, `太高 · 最高 ${formatAmount(max)}`)
            : ev.free || max === null
              ? t('No resale for this event', '本活动不能转售')
              : t('Resale is closed now', '现在不能转售')
        }
        checking={t('Checking…', '正在检查…')}
        idle={t('Enter a price like 25.50', '输入价格，例如 25.50')}
        seal="resale"
      />

      {!ev.free && (
        <div>
          <h3 style={{ fontSize: 'var(--fs-lg)', marginBottom: '0.6rem' }}>{t('If plans change', '如果计划有变')}</h3>
          <ul className="scenarios">
            <Scenario ok text={t('The organizer cancels: you can refund the full ticket price.', '主办方取消：你可以全额退款。')} />
            <Scenario
              ok
              text={t(
                `It moves ${ev.rules.thresholdDays || 1}+ days later: you can refund in full until the new start.`,
                `延期 ${ev.rules.thresholdDays || 1} 天或以上：新开场前可全额退款。`,
              )}
            />
            {ev.rules.voluntaryDeadline > 0 ? (
              <Scenario ok text={t(`You change your mind: refundable until ${fmtDateTime(ev.rules.voluntaryDeadline, lang)}.`, `你改变主意：${fmtDateTime(ev.rules.voluntaryDeadline, lang)} 前可退款。`)} />
            ) : (
              <Scenario ok={false} text={t('You change your mind: no refund, but you can resell or gift it if the rules allow.', '你改变主意：不能退款，但规则允许时可以转售或赠送。')} />
            )}
            {att && att.code !== 0 ? (
              <Scenario
                ok
                text={t(
                  `Fewer than ${att.shareBps / 100}% of tickets are used at the door: unused tickets can be refunded ${hold} after the end.`,
                  `入场的票少于 ${att.shareBps / 100}%：活动结束${hold}后，未使用的票可以退款。`,
                )}
              />
            ) : null}
            <Scenario info text={t(`The organizer is paid ${hold} after the event ends, not before.`, `主办方在活动结束${hold}后才收款，不会更早。`)} />
          </ul>
        </div>
      )}
    </section>
  );
}

function Scenario({ ok, info, text }: { ok?: boolean; info?: boolean; text: string }) {
  return (
    <li>
      {info ? <IInfo /> : ok ? <ICheck style={{ color: 'var(--go)' }} /> : <IX style={{ color: 'var(--stop)' }} />}
      <span>{text}</span>
    </li>
  );
}

// ------------------------------------------------------------------ buy

export function BuyPanel({
  ev,
  st,
  heading,
  seats,
}: {
  ev: EventData;
  st: ReturnType<typeof saleState>;
  /** Overrides the panel title (venues: "Book this table"). */
  heading?: string;
  /** Screenings: the seats picked on the seat map; the quantity follows them. */
  seats?: string[];
}) {
  const t = useT();
  const { lang } = useLang();
  const { address, isConnected, ctx } = useWallet();
  const connect = useConnectSheet();
  const [mode, setMode, gaslessOk] = useMode();
  const [qtyPicked, setQty] = useState(1);
  const qty = seats ? Math.max(1, seats.length) : qtyPicked;
  const run = useRun();
  const [result, setResult] = useState<TxResult>();

  const bought = useQuery({
    queryKey: ['boughtBy', ev.id.toString(), address],
    enabled: !!address,
    queryFn: () => publicClient.readContract({ ...fp(), functionName: 'boughtBy', args: [ev.id, address!] }),
  });
  const left = Math.max(0, ev.rules.capacity - ev.status.sold);
  const boughtN = Number(bought.data ?? 0);
  const walletLeft = ev.rules.walletLimit ? Math.max(0, ev.rules.walletLimit - boughtN) : 20;
  const maxQty = Math.max(1, Math.min(20, left, walletLeft));
  const verdict = useQuery({
    queryKey: ['previewSale', ev.id.toString(), qty, address ?? 'anon'],
    queryFn: () => previewSale(ev.id, qty, address ?? zeroAddress),
  });
  const balance = useTokenBalance(ev.free ? undefined : ev.rules.token, address);
  const cost = ev.price * BigInt(qty);
  const short_ = !ev.free && balance.data !== undefined && balance.data < cost;

  // The verdict in words. The per-wallet limit counts tickets this wallet has bought, not tickets it holds.
  const limitNote = ev.rules.walletLimit
    ? t(`Each wallet can buy up to ${ev.rules.walletLimit}. This wallet has bought ${boughtN}.`, `每个钱包最多可买 ${ev.rules.walletLimit} 张，这个钱包已买 ${boughtN} 张。`)
    : undefined;
  const [no, noWhy]: [string, string | undefined] =
    st === 'cancelled'
      ? [t('Cancelled', '已取消'), t('The event was cancelled, so nothing sells.', '活动已取消，停止售票。')]
      : st === 'soldout'
        ? [t('Sold out', '已售罄'), t('Check the resale market.', '去转售市场看看。')]
        : st === 'notyet'
          ? [t('Not on sale yet', '还没开售'), t(`Sales open ${fmtDateTime(ev.schedule.saleStart, lang)}.`, `${fmtDateTime(ev.schedule.saleStart, lang)} 开售。`)]
          : st === 'ended'
            ? [t('Sales have closed', '已停止售票'), undefined]
            : ev.rules.walletLimit && walletLeft < qty
              ? [walletLeft === 0 ? t('Limit reached', '已达上限') : t(`You can buy ${walletLeft} more`, `你还能买 ${walletLeft} 张`), limitNote]
              : left < qty
                ? [t(`Only ${left} left`, `只剩 ${left} 张`), undefined]
                : [t('Not allowed right now', '现在不允许'), undefined];
  const isSlot = ev.meta.kind === 'dining' || ev.meta.kind === 'play';
  const yes = isSlot
    ? t(`Open · ${left} left`, `可预订 · 剩 ${left}`)
    : address && ev.rules.walletLimit
      ? boughtN === 0
        ? t(`You can buy up to ${walletLeft}`, `你最多可买 ${walletLeft} 张`)
        : t(`You can buy ${walletLeft} more`, `你还能买 ${walletLeft} 张`)
      : t(`On sale · ${left} left`, `在售 · 剩 ${left} 张`);

  const buy = () =>
    run.run(
      async () => {
        const c = await ctx();
        const ok = await previewSale(ev.id, qty, c.account);
        if (!ok) throw new Error(t('The locked rules do not allow this purchase right now.', '锁定的规则现在不允许这次购买。'));
        if (seats && seats.length === 0) throw new Error(t('Pick your seats first.', '请先选座。'));
        const r = await buyTickets(c, ev, qty, mode, seats);
        setResult(r);
        return r;
      },
      { toast: ev.free ? t('Ticket claimed', '已领取门票') : t('Ticket bought', '购票成功'), tx: (r) => r.txHash },
    );

  if (run.phase === 'done' && result)
    return (
      <section className="panel stack" aria-labelledby="bought">
        <h2 id="bought">{qty > 1 ? t('Your tickets', '你的门票') : t('Your ticket', '你的门票')}</h2>
        {(result.ticketIds ?? []).map((tid) => (
          <a key={tid.toString()} className={`ticket cat-${ev.meta.category ?? 'other'}`} href={href(`/me/${tid}`)}>
            <div className="ticket__body">
              <div className="ticket__title">{ev.title}</div>
              <div className="ticket__meta">{fmtDateTime(ev.schedule.start, lang)}</div>
              <span className="small">{t('Tap for your door pass', '点击查看入场码')}</span>
            </div>
            <div className="ticket__stub">
              <span className="stub__small">No.</span>
              <span className="stub__big">{tid.toString()}</span>
            </div>
          </a>
        ))}
        <TxLink hash={run.tx} />
        <div className="row">
          <a className="btn btn--primary" href={href('/me')}>
            {t('My tickets', '我的票')}
          </a>
          <button
            className="btn"
            onClick={() => {
              run.reset();
              setResult(undefined);
            }}
          >
            {t('Buy more', '再买')}
          </button>
        </div>
      </section>
    );

  return (
    <section className="panel stack" aria-labelledby="buy">
      <div className="spread">
        <h2 id="buy">{heading ?? (ev.free ? t('Get a ticket', '领票') : t('Tickets', '购票'))}</h2>
        <span className="stub__mid num" style={{ fontSize: 'var(--fs-2xl)' }}>
          {ev.free ? t('Free', '免费') : `${formatAmount(ev.price)} ${ev.symbol}`}
        </span>
      </div>

      {!seats && ev.rules.walletLimit !== 1 && (
      <div className="spread">
        <span className="small" id="qty-label">
          {t('How many', '数量')}
          {ev.rules.walletLimit ? (
            <span className="xs muted" style={{ display: 'block' }}>
              {address && boughtN > 0
                ? t(`This wallet has bought ${boughtN} of ${ev.rules.walletLimit}`, `这个钱包已买 ${boughtN}/${ev.rules.walletLimit} 张`)
                : t(`Up to ${ev.rules.walletLimit} per wallet`, `每个钱包最多 ${ev.rules.walletLimit} 张`)}
            </span>
          ) : null}
        </span>
        <div className="qty" role="group" aria-labelledby="qty-label">
          <button type="button" onClick={() => setQty((q) => Math.max(1, q - 1))} disabled={qty <= 1} aria-label={t('One less', '减少一张')}>
            −
          </button>
          <output aria-live="polite">{qty}</output>
          <button type="button" onClick={() => setQty((q) => Math.min(maxQty, q + 1))} disabled={qty >= maxQty} aria-label={t('One more', '增加一张')}>
            +
          </button>
        </div>
      </div>
      )}

      <Stamp
        state={verdictOf(verdict)}
        allowed={yes}
        blocked={no}
        blockedTone={st === 'notyet' ? 'calm' : 'stop'}
        checking={t('Checking…', '正在检查…')}
        note={verdict.data === false ? noWhy : undefined}
        seal="sale"
      />

      {!ev.free && (
        <div className="receipt">
          {qty > 1 && (
            <div>
              <span>
                {qty} × {formatAmount(ev.price)} {ev.symbol}
              </span>
              <span>
                {formatAmount(cost)} {ev.symbol}
              </span>
            </div>
          )}
          <div>
            <span>{t('Fees', '手续费')}</span>
            <span>{mode === 'gasless' ? t('0.00 (no gas)', '0.00（免 gas）') : t('a little OKB gas', '少量 OKB gas')}</span>
          </div>
          <div className="total">
            <span>{t('You pay', '你支付')}</span>
            <span>
              {formatAmount(cost)} {ev.symbol}
            </span>
          </div>
          {balance.data !== undefined && (
            <div className="muted">
              <span>{t('In your wallet', '钱包余额')}</span>
              <span>
                {formatAmount(balance.data)} {ev.symbol}
              </span>
            </div>
          )}
        </div>
      )}
      {short_ && (
        <div className="note note--warn">
          {t(`You need ${formatAmount(cost - balance.data!)} more ${ev.symbol}.`, `还差 ${formatAmount(cost - balance.data!)} ${ev.symbol}。`)}
          {IS_LOCAL && t(' Fund the dev wallet from the wallet menu.', ' 可在钱包菜单中给开发钱包充值。')}
        </div>
      )}
      {short_ && <FaucetButton address={address} block />}

      {isConnected && verdict.data === true && !short_ && (
        <Presign>
          {mode === 'gasless'
            ? ev.free
              ? t('Your wallet will ask you to confirm. It’s a signature, not a transaction: no gas.', '钱包会请你确认。这是签名，不是交易：无需 gas。')
              : t(
                  `Your wallet will ask you to approve paying ${formatAmount(cost)} ${ev.symbol} to FairPass. It’s a signature, not a transaction: no gas.`,
                  `钱包会请你批准向 FairPass 支付 ${formatAmount(cost)} ${ev.symbol}。这是签名，不是交易：无需 gas。`,
                )
            : ev.free
              ? t('Your wallet will send one transaction. It needs a tiny bit of OKB for gas.', '钱包会发送一笔交易，需要极少量 OKB 作为 gas。')
              : t('Your wallet will ask twice: allow the payment, then buy. Each needs a tiny bit of OKB for gas.', '钱包会请求两次：先授权付款，再购买。每次都需要极少量 OKB 作为 gas。')}
        </Presign>
      )}
      {!isConnected ? (
        <>
          <button className="btn btn--primary btn--block" onClick={connect.open} data-buy-cta>
            {t('Connect a wallet to continue', '连接钱包以继续')}
          </button>
          {st === 'open' && <FirstTime />}
        </>
      ) : (
        <button className="btn btn--primary btn--block" disabled={run.busy || verdict.data !== true || short_} onClick={buy} data-buy-cta>
          {ev.free
            ? qty > 1
              ? t(`Get ${qty} tickets`, `领取 ${qty} 张`)
              : t('Get ticket', '领取门票')
            : t(`Pay ${formatAmount(cost)} ${ev.symbol}`, `支付 ${formatAmount(cost)} ${ev.symbol}`)}
        </button>
      )}
      {run.busy && (
        <Working>
          {mode === 'direct' && !ev.free
            ? t('Your wallet asks twice: allow the payment, then buy. Then X Layer takes a few seconds…', '钱包会请求两次：先授权付款，再购买。然后 X Layer 需要几秒…')
            : undefined}
        </Working>
      )}
      <ErrorNote text={run.error} />
      <ModeNote mode={mode} setMode={setMode} available={gaslessOk} />
      {connect.sheet}
    </section>
  );
}
