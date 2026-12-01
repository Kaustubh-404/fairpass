import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ATTEND_OPTIONS, describeRules, explorerAddress, formatAmount, maxResaleCents, parseAmount, type RuleLine } from '@fairpass/shared';
import { zeroAddress } from 'viem';
import { IS_LOCAL } from '../env';
import { useLang, useT } from '../i18n';
import { buyTickets, previewResalePrice, previewSale, type TxResult } from '../lib/actions';
import { fp, publicClient } from '../lib/client';
import { saleState, useCreatedAt, useEvent, useNow, useTokenBalance, type EventData } from '../lib/data';
import { fmtDateTime, fmtDay, fmtTime, sameAddr, short } from '../lib/format';
import { href, idParam } from '../lib/router';
import { useWallet } from '../lib/wallet';
import { ChipLink, useChipName, type ChipKind } from '../components/Chip';
import { ErrorNote, ModeNote, TxLink, useMode, useRun, Working } from '../components/Flow';
import { ICal, ICheck, IGlobe, IInfo, ILock, IPin, IUser, IX } from '../components/Icons';
import { Poster } from '../components/Poster';
import { Stamp, verdictOf } from '../components/Stamp';
import { useConnectSheet } from '../components/Wallet';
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
  return <EventView ev={q.data} />;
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
  const refundsOpen = ev.status.delayDays > 0 && ev.status.delayDays >= ev.rules.thresholdDays && now <= ev.status.refundWindowEnd;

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
              <span>
                {t('Organizer', '主办方')}{' '}
                <a href={explorerAddress(ev.rules.organizer)} target="_blank" rel="noreferrer noopener" className="num">
                  {short(ev.rules.organizer)}
                </a>
                {isOrganizer && (
                  <>
                    {' '}
                    <a className="pill pill--pink" href={href(`/org/${ev.id}`)}>
                      {t('Manage your event', '管理你的活动')}
                    </a>
                  </>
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
        <div className="stack" style={{ ['--gap' as string]: '1.25rem' }}>
          {ev.meta.description && (
            <section className="panel" aria-labelledby="about">
              <h2 id="about">{t('About', '简介')}</h2>
              <p className="desc prose">{ev.meta.description}</p>
            </section>
          )}
          <RulesCard ev={ev} />
          <TestRules ev={ev} />
        </div>
        <aside className="evgrid__side">
          <BuyPanel ev={ev} st={st} />
        </aside>
      </div>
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

export function RuleGroups({ lines }: { lines: RuleLine[] }) {
  const chipName = useChipName();
  return (
    <div className="rules">
      {ORDER.filter((k) => lines.some((l) => l.chip === k)).map((k) => (
        <div className="rules__chip" key={k}>
          <ChipLink kind={k} label={chipName(k)} />
          <ul>
            {lines
              .filter((l) => l.chip === k)
              .map((l) => (
                <li key={l.title}>
                  <b>{l.title}</b>
                  <span>{l.detail}</span>
                </li>
              ))}
          </ul>
        </div>
      ))}
    </div>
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
      <p className="small muted">
        {t('Each rule is enforced by a public logic chip. Tap a chip to see it on X Layer.', '每条规则都由公开的逻辑芯片执行。点击芯片可在 X Layer 上查看。')}
      </p>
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
  const hold = ev.rules.holdSecs % 86400 === 0 ? t(`${ev.rules.holdSecs / 86400} days`, `${ev.rules.holdSecs / 86400} 天`) : t(`${Math.round(ev.rules.holdSecs / 3600)} hours`, `${Math.round(ev.rules.holdSecs / 3600)} 小时`);

  return (
    <section className="panel stack" aria-labelledby="test">
      <div>
        <h2 id="test">{t('Test the rules', '测试规则')}</h2>
        <p className="small muted">
          {t('Ask the Resale chip on X Layer whether a resale price would be accepted right now. It is a free read.', '直接询问 X Layer 上的转售芯片：这个转售价格现在能否通过。这是免费读取。')}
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
        allowed={t('Allowed', '允许')}
        blocked={t('Blocked by the Resale chip', '被转售芯片拦下')}
        checking={t('Asking the chip…', '正在询问芯片…')}
        idle={t('Enter a price like 25.50', '输入价格，例如 25.50')}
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

function BuyPanel({ ev, st }: { ev: EventData; st: ReturnType<typeof saleState> }) {
  const t = useT();
  const { lang } = useLang();
  const { address, isConnected, ctx } = useWallet();
  const connect = useConnectSheet();
  const [mode, setMode, gaslessOk] = useMode();
  const [qty, setQty] = useState(1);
  const run = useRun();
  const [result, setResult] = useState<TxResult>();

  const bought = useQuery({
    queryKey: ['boughtBy', ev.id.toString(), address],
    enabled: !!address,
    queryFn: () => publicClient.readContract({ ...fp(), functionName: 'boughtBy', args: [ev.id, address!] }),
  });
  const left = Math.max(0, ev.rules.capacity - ev.status.sold);
  const walletLeft = ev.rules.walletLimit ? Math.max(0, ev.rules.walletLimit - Number(bought.data ?? 0)) : 20;
  const maxQty = Math.max(1, Math.min(20, left, walletLeft));
  const verdict = useQuery({
    queryKey: ['previewSale', ev.id.toString(), qty, address ?? 'anon'],
    queryFn: () => previewSale(ev.id, qty, address ?? zeroAddress),
  });
  const balance = useTokenBalance(ev.free ? undefined : ev.rules.token, address);
  const cost = ev.price * BigInt(qty);
  const short_ = !ev.free && balance.data !== undefined && balance.data < cost;

  const reason =
    st === 'cancelled'
      ? t('The event was cancelled, so nothing sells.', '活动已取消，停止售票。')
      : st === 'soldout'
        ? t('Sold out. Check the resale market.', '已售罄。去转售市场看看。')
        : st === 'notyet'
          ? t(`Sales open ${fmtDateTime(ev.schedule.saleStart, lang)}.`, `${fmtDateTime(ev.schedule.saleStart, lang)} 开售。`)
          : st === 'ended'
            ? t('Sales have closed.', '已停止售票。')
            : ev.rules.walletLimit && walletLeft < qty
              ? t(`You can hold at most ${ev.rules.walletLimit} per wallet.`, `每个钱包最多 ${ev.rules.walletLimit} 张。`)
              : left < qty
                ? t(`Only ${left} left.`, `只剩 ${left} 张。`)
                : undefined;

  const buy = () =>
    run.run(
      async () => {
        const c = await ctx();
        const ok = await previewSale(ev.id, qty, c.account);
        if (!ok) throw new Error(t('The Sale chip said no. The locked rules do not allow this purchase right now.', '售票芯片拒绝了。锁定的规则现在不允许这次购买。'));
        const r = await buyTickets(c, ev, qty, mode);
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
        <h2 id="buy">{ev.free ? t('Get a ticket', '领票') : t('Tickets', '购票')}</h2>
        <span className="stub__mid num" style={{ fontSize: 'var(--fs-2xl)' }}>
          {ev.free ? t('Free', '免费') : `${formatAmount(ev.price)} ${ev.symbol}`}
        </span>
      </div>

      <div className="spread">
        <span className="small" id="qty-label">
          {t('How many', '数量')}
          {ev.rules.walletLimit ? (
            <span className="xs muted" style={{ display: 'block' }}>
              {t(`Up to ${ev.rules.walletLimit} per wallet`, `每个钱包最多 ${ev.rules.walletLimit} 张`)}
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

      <Stamp
        state={verdictOf(verdict)}
        allowed={t('Sale chip: yes', '售票芯片：允许')}
        blocked={t('Sale chip: no', '售票芯片：拒绝')}
        checking={t('Asking the Sale chip…', '正在询问售票芯片…')}
        note={verdict.data === false ? reason : undefined}
      />

      {!ev.free && (
        <div className="receipt">
          <div>
            <span>
              {qty} × {formatAmount(ev.price)} {ev.symbol}
            </span>
            <span>
              {formatAmount(cost)} {ev.symbol}
            </span>
          </div>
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

      {!isConnected ? (
        <button className="btn btn--primary btn--block" onClick={connect.open}>
          {t('Connect a wallet to continue', '连接钱包以继续')}
        </button>
      ) : (
        <button className="btn btn--primary btn--block" disabled={run.busy || verdict.data !== true || short_} onClick={buy}>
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
