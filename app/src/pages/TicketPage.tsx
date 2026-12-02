import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useQuery } from '@tanstack/react-query';
import { encodePass, formatAmount, maxResaleCents, parseAmount, resaleSplit } from '@fairpass/shared';
import type { Address } from 'viem';
import { useLang, useT } from '../i18n';
import {
  cancelListing,
  giftTicket,
  listTicket,
  previewDoor,
  previewGift,
  previewRefund,
  previewResalePrice,
  refundTicket,
  selfCheckIn,
  signPass,
  PASS_LIFETIME,
  type DoorPassSig,
  type Mode,
} from '../lib/actions';
import { tickets as ticketsContract, publicClient } from '../lib/client';
import { useEvent, useNow, useTicket, type EventData, type TicketData } from '../lib/data';
import { doorPassTime, type TicketPhase } from '../lib/status';
import { fmtDateTime, fmtDayMonth, fmtTime, isAddress40, sameAddr, short } from '../lib/format';
import { href, idParam, useRoute } from '../lib/router';
import { useWallet } from '../lib/wallet';
import { ErrorNote, ModeNote, Presign, TxLink, useMode, useRun, Working } from '../components/Flow';
import { IBack, IGift, IRefund, ITag } from '../components/Icons';
import { QR } from '../components/QR';
import { Sheet } from '../components/Sheet';
import { Stamp, verdictOf } from '../components/Stamp';
import { useTicketStatus } from '../components/TicketCard';
import { useConnectSheet } from '../components/Wallet';
import { catOf } from '../lib/venues';
import { useTakenSeats } from '../components/SeatMap';

/**
 * Tickets refunded in this session: the token is burned, so the page shows a receipt instead. The
 * entry is written before the refund is sent, because the ticket can vanish from the chain (and the
 * page re-render) before the relayer's answer arrives.
 */
const refunded = new Map<string, { tx?: string; amount: string }>();
const refundListeners = new Set<() => void>();
function setRefunded(id: string, v?: { tx?: string; amount: string }) {
  if (v) refunded.set(id, v);
  else refunded.delete(id);
  refundListeners.forEach((l) => l());
}
function useRefunded(id?: string) {
  return useSyncExternalStore(
    (cb) => {
      refundListeners.add(cb);
      return () => refundListeners.delete(cb);
    },
    () => (id ? refunded.get(id) : undefined),
  );
}

function BackToTickets() {
  const t = useT();
  return (
    <a className="backlink" href={href('/me')}>
      <IBack />
      <span>{t('My tickets', '我的票')}</span>
    </a>
  );
}

export default function TicketPage({ id }: { id?: string }) {
  const t = useT();
  const ticketId = idParam(id);
  const tq = useTicket(ticketId);
  const eq = useEvent(tq.data?.eventId);
  const done = useRefunded(ticketId?.toString());
  const headRef = useRef<HTMLHeadingElement>(null);
  const showReceipt = tq.isError && !!done;
  useEffect(() => {
    if (showReceipt) headRef.current?.focus();
  }, [showReceipt]);
  if (showReceipt && done)
    return (
      <div className="wrap page-head" style={{ maxWidth: 760 }}>
        <BackToTickets />
        <h1 ref={headRef} tabIndex={-1} className="pass-heading" style={{ marginTop: '0.5rem' }}>
          {t('Refunded', '已退款')}
        </h1>
        <p className="note note--go" style={{ marginTop: '1rem' }}>
          {t(`${done.amount} is back in your wallet. The ticket no longer exists.`, `${done.amount} 已退回你的钱包。这张票已不存在。`)}
        </p>
        <p style={{ marginTop: '1rem' }}>
          <TxLink hash={done.tx} />
        </p>
        <p style={{ marginTop: '1rem' }}>
          <a className="btn btn--primary" href={href('/me')}>
            {t('My tickets', '我的票')}
          </a>
        </p>
      </div>
    );
  if (!ticketId || tq.isError)
    return (
      <div className="wrap page-head">
        <h1>{t('Ticket not found', '找不到这张票')}</h1>
        <p>{t('It may have been refunded, or the number is wrong.', '它可能已经退款，或者票号不对。')}</p>
        <p>
          <a className="btn" href={href('/me')}>
            {t('My tickets', '我的票')}
          </a>
        </p>
      </div>
    );
  if (!tq.data || !eq.data)
    return (
      <div className="wrap page-head">
        <div className="skeleton" style={{ minHeight: 360 }} />
      </div>
    );
  return <TicketView ticket={tq.data} ev={eq.data} />;
}

type SheetKind = 'sell' | 'gift' | 'refund' | null;

/** The ticket and its door pass are the page; selling, giving and refunding are quiet secondary actions. */
function TicketView({ ticket, ev }: { ticket: TicketData; ev: EventData }) {
  const t = useT();
  const { lang } = useLang();
  const { address, isConnected } = useWallet();
  const connect = useConnectSheet();
  const route = useRoute();
  const mine = sameAddr(address, ticket.holder);
  const s = useTicketStatus(ticket, ev);
  const now = s.now;
  const [mode, setMode, gaslessOk] = useMode();
  const [sheet, setSheet] = useState<SheetKind>(null);
  const autoPass = route.query.get('pass') === '1';

  const beforeCutoff = now <= ev.schedule.start - ev.rules.resaleCutoff;
  const active = !ticket.used && !ev.status.cancelled && now <= ev.schedule.end;
  const listed = ticket.listedPrice > 0n;
  const canSell = active && !listed && !ev.free && maxResaleCents(ev.rules.priceCents, ev.rules.capCode) !== null && beforeCutoff;
  const canGift = active && ev.rules.giftsAllowed && beforeCutoff;
  // Cancelled and ended tickets carry their refund on the stub itself.
  const canRefund = !ev.free && !ticket.used && (s.phase === 'upcoming' || s.phase === 'newdate' || s.phase === 'doors' || s.phase === 'listed');
  const amount = `${formatAmount(ticket.refundValue)} ${ev.symbol}`;
  const seats = useTakenSeats(ev.id, ev.meta.kind === 'movie');
  const seat = seats.data?.byTicket[ticket.id.toString()];

  return (
    <div className="wrap" style={{ maxWidth: 760 }}>
      <div className="page-head" style={{ paddingBottom: '0.5rem' }}>
        <BackToTickets />
      </div>
      <article className={`ticket ticket--v ${catOf(ev)}${s.tone}`}>
        <div className="ticket__body" style={{ padding: '1.25rem' }}>
          <div className="spread">
            <div className="row" style={{ gap: '0.4rem' }}>
              {s.pills.map((p) => (
                <span key={p.text} className={p.cls}>
                  {p.text}
                </span>
              ))}
            </div>
            <span className="small muted num">
              {t('Ticket', '票号')} No. {ticket.id.toString()}
            </span>
          </div>
          <h1 style={{ fontSize: 'var(--fs-3xl)' }}>
            <a href={href(`/e/${ev.id}`)} style={{ textDecoration: 'none' }}>
              {ev.title}
            </a>
          </h1>
          <div className="ticket__meta">{fmtDateTime(ev.schedule.start, lang)}</div>
          <div className="ticket__meta">{ev.meta.online ? t('Online event', '线上活动') : [ev.meta.venue, ev.meta.city].filter(Boolean).join(', ')}</div>
          <div className="ticket__meta">
            {ev.meta.online ? t('Opens', '开放') : t('Doors open', '开门')} {fmtDateTime(ev.schedule.doorsOpen, lang)}
          </div>
          <dl className="kv" style={{ marginTop: '0.5rem' }}>
            <dt>{t('Holder', '持有人')}</dt>
            <dd className="num">{mine ? t('You', '你') : short(ticket.holder)}</dd>
            {seat && (
              <>
                <dt>{t('Seat', '座位')}</dt>
                <dd className="num">{seat}</dd>
              </>
            )}
            {!ev.free && !ticket.used && (
              <>
                <dt>{t('Refund value', '可退金额')}</dt>
                <dd>{amount}</dd>
              </>
            )}
          </dl>
        </div>
        <div className="ticket__stub">
          <StubContent ticket={ticket} ev={ev} mine={mine} phase={s.phase} refundOpen={s.refundOpen} refundKnown={s.refundKnown} now={now} mode={mode} autoPass={autoPass} onRefund={() => setSheet('refund')} />
        </div>
      </article>

      {!isConnected && (
        <div className="empty" style={{ marginTop: '1.5rem' }}>
          <p>{t('Connect the wallet that holds this ticket to use it.', '连接持有这张票的钱包即可使用。')}</p>
          <button className="btn btn--primary" onClick={connect.open}>
            {t('Connect a wallet', '连接钱包')}
          </button>
          {connect.sheet}
        </div>
      )}
      {isConnected && !mine && (
        <p className="note" style={{ marginTop: '1.5rem' }}>
          {t('This ticket belongs to another wallet.', '这张票属于另一个钱包。')}
        </p>
      )}

      {mine && (listed || canSell || canGift || canRefund) && (
        <section className="stack" aria-labelledby="manage" style={{ marginTop: '1.5rem', ['--gap' as string]: '0.75rem' }}>
          <h2 id="manage" className="sr-only">
            {t('Manage this ticket', '管理这张票')}
          </h2>
          {listed && <Listed ticket={ticket} ev={ev} mode={mode} />}
          {(canSell || canGift || canRefund) && (
            <div className="tkt__actions">
              {canSell && (
                <button className="btn" onClick={() => setSheet('sell')} aria-haspopup="dialog">
                  <ITag /> {t('Sell', '转售')}
                </button>
              )}
              {canGift && (
                <button className="btn" onClick={() => setSheet('gift')} aria-haspopup="dialog">
                  <IGift /> {t('Give to a friend', '送给朋友')}
                </button>
              )}
              {canRefund && (
                <button className="btn" onClick={() => setSheet('refund')} aria-haspopup="dialog">
                  <IRefund /> {t('Refund', '退款')}
                </button>
              )}
            </div>
          )}
          <ModeNote mode={mode} setMode={setMode} available={gaslessOk} />
        </section>
      )}
      {mine && (
        <div style={{ marginTop: '1.5rem' }}>
          <OnchainArt id={ticket.id} />
        </div>
      )}

      <Sheet open={sheet === 'sell'} onClose={() => setSheet(null)} title={t('Sell this ticket', '转售这张票')}>
        {sheet === 'sell' && <Sell ticket={ticket} ev={ev} mode={mode} onDone={() => setSheet(null)} />}
      </Sheet>
      <Sheet open={sheet === 'gift'} onClose={() => setSheet(null)} title={t('Give to a friend', '送给朋友')}>
        {sheet === 'gift' && <Gift ticket={ticket} mode={mode} onDone={() => setSheet(null)} />}
      </Sheet>
      <Sheet open={sheet === 'refund'} onClose={() => setSheet(null)} title={t(`Refund ${amount}?`, `退款 ${amount}？`)}>
        {sheet === 'refund' && <Refund ticket={ticket} ev={ev} mode={mode} phase={s.phase} onClose={() => setSheet(null)} />}
      </Sheet>
    </div>
  );
}

// ------------------------------------------------------------------ the stub

function StubContent(p: {
  ticket: TicketData;
  ev: EventData;
  mine: boolean;
  phase: TicketPhase;
  refundOpen: boolean;
  refundKnown: boolean;
  now: number;
  mode: Mode;
  autoPass: boolean;
  onRefund: () => void;
}) {
  const { ticket, ev, phase } = p;
  if (phase === 'cancelled' || phase === 'ended') return <Over {...p} />;
  if (ev.rules.selfCheckIn) return <JoinOnline ticket={ticket} ev={ev} mine={p.mine} mode={p.mode} />;
  if (phase === 'attended') return <Admitted ticket={ticket} ev={ev} />;
  return <DoorPass ticket={ticket} ev={ev} mine={p.mine} autoStart={p.autoPass} />;
}

/** Used at the door: a keepsake, not a rejection. */
function Admitted({ ticket, ev }: { ticket: TicketData; ev: EventData }) {
  const t = useT();
  const { lang } = useLang();
  return (
    <div className="tkt__state">
      <Stamp
        state="allowed"
        allowed={t(`Admitted · ${fmtDayMonth(ev.schedule.start, lang)} · No. ${ticket.id}`, `已入场 · ${fmtDayMonth(ev.schedule.start, lang)} · ${ticket.id} 号`)}
        blocked=""
        seal="door"
      />
      <p className="small">{t('Each ticket opens the door once. This one did. Keep it as a souvenir.', '每张票只能入场一次，这张已经用过了。留作纪念吧。')}</p>
    </div>
  );
}

/** Cancelled, or over without being used: say plainly whether money is coming back. */
function Over({ ticket, ev, mine, phase, refundOpen, refundKnown, now, onRefund }: { ticket: TicketData; ev: EventData; mine: boolean; phase: TicketPhase; refundOpen: boolean; refundKnown: boolean; now: number; onRefund: () => void }) {
  const t = useT();
  const { lang } = useLang();
  const amount = `${formatAmount(ticket.refundValue)} ${ev.symbol}`;
  const cancelled = phase === 'cancelled';
  const attendanceRefundsAt = ev.schedule.end + ev.rules.holdSecs;
  let text: string;
  if (cancelled)
    text = ev.free
      ? t('The organizer cancelled. It was a free ticket, so there is nothing to refund.', '主办方取消了活动。这是免费票，没有需要退的钱。')
      : refundOpen || !refundKnown
        ? t(`The organizer cancelled. Your ${amount} is still in escrow: take it back in full.`, `主办方取消了活动。你的 ${amount} 仍在托管中：可以全额取回。`)
        : t('The organizer cancelled.', '主办方取消了活动。');
  else if (ev.free) text = t('You didn’t use this ticket.', '你没有使用这张票。');
  else if (refundOpen) text = t(`You didn’t use this ticket, and refunds are open: ${amount}.`, `你没有使用这张票，现在可以退款：${amount}。`);
  else if (!refundKnown) text = t('You didn’t use this ticket.', '你没有使用这张票。');
  else if (ev.rules.attendCode && now < attendanceRefundsAt)
    text = t(
      `You didn’t use this ticket. If too few people got in, refunds open ${fmtDateTime(attendanceRefundsAt, lang)}.`,
      `你没有使用这张票。如果入场人数不足，${fmtDateTime(attendanceRefundsAt, lang)} 开放退款。`,
    );
  else text = t('You didn’t use this ticket. It can’t be refunded: the show went ahead.', '你没有使用这张票。演出已照常举行，无法退款。');
  return (
    <div className="tkt__state">
      <span className="stub__mid">{cancelled ? t('Event cancelled', '活动已取消') : t('This show has ended', '演出已结束')}</span>
      <p className="small">{text}</p>
      {mine && !ev.free && refundOpen && (
        <button className="btn btn--ink btn--lg btn--block" onClick={onRefund} aria-haspopup="dialog">
          {t(`Refund ${amount}`, `退款 ${amount}`)}
        </button>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ door pass

function DoorPass({ ticket, ev, mine, autoStart }: { ticket: TicketData; ev: EventData; mine: boolean; autoStart: boolean }) {
  const t = useT();
  const { lang } = useLang();
  const { ctx } = useWallet();
  const run = useRun();
  const [pass, setPass] = useState<DoorPassSig | null>(null);
  const now = useNow(1000);
  const headRef = useRef<HTMLHeadingElement>(null);
  const started = useRef(false);
  const make = () =>
    run.run(async () => {
      const p = await signPass(await ctx(), ticket.id);
      setPass(p);
      return p;
    });
  // "Show door pass" on the My tickets card lands here with ?pass=1: make it straight away, once.
  useEffect(() => {
    if (!autoStart || !mine || started.current) return;
    started.current = true;
    history.replaceState(null, '', href(`/me/${ticket.id}`));
    make();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoStart, mine]);
  // The button that made the pass is gone: put focus on the pass so it is announced.
  useEffect(() => {
    if (pass) headRef.current?.focus();
  }, [pass]);
  if (!mine) return <p className="small">{t('Only the holder can show the door pass.', '只有持票人可以出示入场码。')}</p>;
  const left = pass ? Math.min(PASS_LIFETIME, Number(pass.validUntil) - now) : 0;
  const soon = doorPassTime(ev, now);
  if (pass && left > 0) {
    const payload = encodePass(pass.ticketId, pass.validUntil, pass.sig);
    const mm = Math.floor(left / 60);
    const ss = String(left % 60).padStart(2, '0');
    return (
      <div className="stack" style={{ width: '100%', ['--gap' as string]: '0.6rem' }} data-pass={payload}>
        <h2 ref={headRef} tabIndex={-1} className="stub__mid pass-heading" style={{ textAlign: 'center' }}>
          {t('Door pass', '入场码')}
        </h2>
        <QR value={payload} label={t(`Door pass QR code for ticket ${ticket.id}`, `票号 ${ticket.id} 的入场二维码`)} />
        <p className="pass-timer" role="timer" aria-live="off">
          {t('Valid for', '有效时间')} <b className="num">{mm}:{ss}</b>
        </p>
        <p className="small" style={{ textAlign: 'center' }}>
          {t('Show this to the door staff. It only works for this ticket, in your hands, for a few minutes.', '向检票人员出示。它只对这张票有效，且只在几分钟内有效。')}
        </p>
      </div>
    );
  }
  const doorsNow = now >= ev.schedule.doorsOpen;
  return (
    <div className="tkt__state">
      <h2 className="stub__mid">{t('Door pass', '入场码')}</h2>
      <p className="small">
        {pass
          ? t('Your pass expired. Make a fresh one: confirm in your wallet again (free, no gas).', '入场码已过期。请在钱包中再次确认以生成新的（免费，无需 gas）。')
          : soon
            ? doorsNow
              ? t('Doors are open. Your wallet confirms (free, no gas) and a QR code appears that works for 10 minutes.', '已经开门。在钱包里确认（免费，无需 gas）后会出现 10 分钟内有效的二维码。')
              : t(
                  `Doors open at ${fmtTime(ev.schedule.doorsOpen, lang)}. At the door, your wallet confirms (free, no gas) and a QR code appears that works for 10 minutes.`,
                  `${fmtTime(ev.schedule.doorsOpen, lang)} 开门。到门口在钱包里确认（免费，无需 gas）后会出现 10 分钟内有效的二维码。`,
                )
            : t(
                `Make it at the door, from ${fmtDateTime(ev.schedule.doorsOpen, lang)}. It works for 10 minutes, so there is no need to make it early.`,
                `到门口再生成，${fmtDateTime(ev.schedule.doorsOpen, lang)} 起可用。它只在 10 分钟内有效，不必提前生成。`,
              )}
      </p>
      <button className={soon || pass ? 'btn btn--ink btn--lg btn--block' : 'btn btn--ink'} disabled={run.busy} onClick={make}>
        {pass ? t('Refresh my door pass', '刷新入场码') : t('Show door pass', '显示入场码')}
      </button>
      {run.busy && <Working>{t('Confirm in your wallet…', '请在钱包中确认…')}</Working>}
      <ErrorNote text={run.error} />
    </div>
  );
}

function JoinOnline({ ticket, ev, mine, mode }: { ticket: TicketData; ev: EventData; mine: boolean; mode: Mode }) {
  const t = useT();
  const { lang } = useLang();
  const { ctx } = useWallet();
  const run = useRun();
  const now = useNow(5000);
  const verdict = useQuery({ queryKey: ['previewDoor', ticket.id.toString()], queryFn: () => previewDoor(ticket.id), enabled: mine && !ticket.used });
  if (ticket.used)
    return (
      <div className="tkt__state">
        <Stamp state="allowed" allowed={t('You are checked in', '你已签到')} blocked="" seal="door" />
        {ev.meta.link ? (
          <a className="btn btn--ink btn--lg btn--block" href={ev.meta.link} target="_blank" rel="noreferrer noopener">
            {t('Open the event link', '打开活动链接')}
          </a>
        ) : (
          <p className="small">{t('The organizer has not shared a link yet.', '主办方还没有分享链接。')}</p>
        )}
      </div>
    );
  if (!mine) return <p className="small">{t('Only the holder can join.', '只有持票人可以加入。')}</p>;
  return (
    <div className="tkt__state">
      <h2 className="stub__mid">{t('Online event', '线上活动')}</h2>
      <Stamp
        state={verdictOf(verdict)}
        allowed={t('Doors are open', '已经开放')}
        blocked={t('Doors aren’t open yet', '还没开放')}
        blockedTone="calm"
        checking={t('Checking…', '正在检查…')}
        seal="door"
        note={verdict.data === false && now < ev.schedule.doorsOpen ? t(`Opens ${fmtDateTime(ev.schedule.doorsOpen, lang)}`, `${fmtDateTime(ev.schedule.doorsOpen, lang)} 开放`) : undefined}
      />
      {mode === 'gasless' && verdict.data === true && <Presign>{t('Your wallet will ask you to confirm. It’s a signature, not a transaction: no gas.', '钱包会请你确认。这是签名，不是交易：无需 gas。')}</Presign>}
      <button
        className="btn btn--ink btn--lg btn--block"
        disabled={run.busy || verdict.data !== true}
        onClick={() =>
          run.run(
            async () => {
              const c = await ctx();
              if (!(await previewDoor(ticket.id))) throw new Error(t('Doors are not open yet.', '现在还没开放。'));
              return selfCheckIn(c, ticket.id, mode);
            },
            { toast: t('Checked in', '已签到'), tx: (r) => r.txHash },
          )
        }
      >
        {t('Join online event', '加入线上活动')}
      </button>
      {run.busy && <Working />}
      <ErrorNote text={run.error} />
    </div>
  );
}

/** Close the sheet once its action went through (the toast carries the receipt link). */
function useCloseWhenDone(phase: string, onDone: () => void) {
  useEffect(() => {
    if (phase === 'done') onDone();
  }, [phase, onDone]);
}

// ------------------------------------------------------------------ sell

function Sell({ ticket, ev, mode, onDone }: { ticket: TicketData; ev: EventData; mode: Mode; onDone: () => void }) {
  const t = useT();
  const { ctx } = useWallet();
  const run = useRun();
  useCloseWhenDone(run.phase, onDone);
  const maxCents = maxResaleCents(ev.rules.priceCents, ev.rules.capCode) ?? 0;
  const max = BigInt(maxCents) * 10_000n;
  const maxText = `${formatAmount(max)} ${ev.symbol}`;
  const [text, setText] = useState(() => formatAmount(max).replace(/,/g, ''));
  const price = useMemo(() => {
    try {
      const p = parseAmount(text);
      return p > 0n ? p : null;
    } catch {
      return null;
    }
  }, [text]);
  const verdict = useQuery({
    queryKey: ['previewResalePrice', ev.id.toString(), price?.toString()],
    enabled: price !== null,
    queryFn: () => previewResalePrice(ev.id, price!),
  });
  const split = price !== null ? resaleSplit(price, ev.rules.royaltyBps) : null;

  return (
    <div className="stack">
      <div className="field">
        <label htmlFor="sell-price">{t('Your price', '你的价格')}</label>
        <div className="affix">
          <input id="sell-price" className="input num" inputMode="decimal" autoComplete="off" value={text} onChange={(e) => setText(e.target.value)} aria-describedby="sell-hint" />
          <span className="affix__tag">{ev.symbol}</span>
        </div>
        <span className="hint" id="sell-hint">
          {t(`The organizer locked the cap at ${maxText}. Nobody can sell above it.`, `主办方把上限锁定在 ${maxText}，任何人都不能高于此价出售。`)}
        </span>
      </div>
      <Stamp
        state={price === null ? 'idle' : verdictOf(verdict)}
        allowed={t(`OK · within the ${maxText} cap`, `可以 · 在 ${maxText} 上限内`)}
        blocked={price !== null && price > max ? t(`Too high · max ${formatAmount(max)}`, `太高 · 最高 ${formatAmount(max)}`) : t('Resale is closed now', '现在不能转售')}
        checking={t('Checking…', '正在检查…')}
        idle={t('Enter a price', '请输入价格')}
        seal="resale"
      />
      {split && (
        <div className="receipt">
          <div>
            <span>{t('Buyer pays', '买家支付')}</span>
            <span>
              {formatAmount(price!)} {ev.symbol}
            </span>
          </div>
          <div className="muted">
            <span>{t('FairPass fee (1%)', 'FairPass 手续费（1%）')}</span>
            <span>
              −{formatAmount(split.fee)} {ev.symbol}
            </span>
          </div>
          {ev.rules.royaltyBps > 0 && (
            <div className="muted">
              <span>{t(`Organizer share (${ev.rules.royaltyBps / 100}%)`, `主办方分成（${ev.rules.royaltyBps / 100}%）`)}</span>
              <span>
                −{formatAmount(split.royalty)} {ev.symbol}
              </span>
            </div>
          )}
          <div className="total">
            <span>{t('You receive', '你将收到')}</span>
            <span>
              {formatAmount(split.seller)} {ev.symbol}
            </span>
          </div>
        </div>
      )}
      {mode === 'gasless' && (
        <Presign>{t('Your wallet will ask you to confirm the listing. It’s a signature, not a transaction: no gas.', '钱包会请你确认挂单。这是签名，不是交易：无需 gas。')}</Presign>
      )}
      <button
        className="btn btn--primary btn--block"
        disabled={run.busy || verdict.data !== true || price === null}
        onClick={() =>
          run.run(
            async () => {
              const c = await ctx();
              if (!(await previewResalePrice(ev.id, price!))) throw new Error(t('That price is over the locked cap.', '这个价格超过了锁定的上限。'));
              return listTicket(c, ticket.id, price!, mode);
            },
            { toast: t('Listed for resale', '已挂出转售'), tx: (r) => r.txHash },
          )
        }
      >
        {price ? t(`List for ${formatAmount(price)} ${ev.symbol}`, `以 ${formatAmount(price)} ${ev.symbol} 挂出`) : t('List for resale', '挂出转售')}
      </button>
      {run.busy && <Working />}
      <ErrorNote text={run.error} />
    </div>
  );
}

function Listed({ ticket, ev, mode }: { ticket: TicketData; ev: EventData; mode: Mode }) {
  const t = useT();
  const { ctx } = useWallet();
  const run = useRun();
  const split = resaleSplit(ticket.listedPrice, ev.rules.royaltyBps);
  return (
    <section className="panel stack" aria-labelledby="listed" style={{ ['--gap' as string]: '0.75rem' }}>
      <h3 id="listed" className="row" style={{ fontSize: 'var(--fs-lg)', margin: 0 }}>
        <ITag width={20} height={20} /> {t(`Listed for ${formatAmount(ticket.listedPrice)} ${ev.symbol}`, `以 ${formatAmount(ticket.listedPrice)} ${ev.symbol} 转售中`)}
      </h3>
      <p className="small">
        {t(
          `If it sells you receive ${formatAmount(split.seller)} ${ev.symbol}, and the ticket moves to the buyer.`,
          `售出后你将收到 ${formatAmount(split.seller)} ${ev.symbol}，门票转给买家。`,
        )}
      </p>
      {mode === 'gasless' && (
        <Presign>{t('Cancelling asks your wallet for a signature, not a transaction: no gas.', '取消转售需要在钱包里签名，不是交易：无需 gas。')}</Presign>
      )}
      <div className="row">
        <a className="btn" href={href('/market')}>
          {t('See it on the market', '在市场中查看')}
        </a>
        <button
          className="btn"
          disabled={run.busy}
          onClick={() => run.run(async () => cancelListing(await ctx(), ticket.id, mode), { toast: t('Listing cancelled', '已取消转售'), tx: (r) => r.txHash })}
        >
          {t('Cancel listing', '取消转售')}
        </button>
      </div>
      {run.busy && <Working />}
      <ErrorNote text={run.error} />
    </section>
  );
}

// ------------------------------------------------------------------ gift

function Gift({ ticket, mode, onDone }: { ticket: TicketData; mode: Mode; onDone: () => void }) {
  const t = useT();
  const { ctx } = useWallet();
  const run = useRun();
  useCloseWhenDone(run.phase, onDone);
  const [to, setTo] = useState('');
  const valid = isAddress40(to);
  const verdict = useQuery({
    queryKey: ['previewGift', ticket.id.toString(), to.toLowerCase()],
    enabled: valid,
    queryFn: () => previewGift(ticket.holder, ticket.id, to.trim() as Address),
  });
  return (
    <div className="stack">
      <p className="small">
        {t('Free. The ticket moves straight to their wallet, and your door pass stops working.', '免费。门票直接转到对方钱包，你的入场码会失效。')}
        {ticket.listedPrice > 0n && t(' Your resale listing is removed.', ' 你的转售挂单会被撤下。')}
      </p>
      <div className="field">
        <label htmlFor="gift-to">{t('Their wallet address', '对方的钱包地址')}</label>
        <input
          id="gift-to"
          className="input num"
          placeholder="0x…"
          autoComplete="off"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          value={to}
          onChange={(e) => setTo(e.target.value)}
          aria-invalid={to.length > 0 && !valid}
          aria-describedby="gift-hint"
        />
        <span className={to.length > 0 && !valid ? 'err' : 'hint'} id="gift-hint">
          {to.length > 0 && !valid
            ? t('That is not a wallet address (0x followed by 40 characters).', '这不是有效的钱包地址（0x 加 40 个字符）。')
            : t('Ask your friend to copy it from their wallet app. It starts with 0x.', '请朋友从钱包应用里复制，以 0x 开头。')}
        </span>
      </div>
      {valid && (
        <Stamp
          state={verdictOf({ data: verdict.data?.ok, isFetching: verdict.isFetching })}
          allowed={t('You can give it', '可以赠送')}
          blocked={t('Can’t give it now', '现在不能赠送')}
          checking={t('Checking…', '正在检查…')}
          note={verdict.data && !verdict.data.ok ? verdict.data.reason : undefined}
          seal="resale"
        />
      )}
      {mode === 'gasless' && valid && (
        <Presign>{t('Your wallet will ask you to confirm. It’s a signature, not a transaction: no gas.', '钱包会请你确认。这是签名，不是交易：无需 gas。')}</Presign>
      )}
      <button
        className="btn btn--primary btn--block"
        disabled={run.busy || !valid || verdict.data?.ok !== true}
        onClick={() =>
          run.run(
            async () => {
              const c = await ctx();
              const v = await previewGift(c.account, ticket.id, to.trim() as Address);
              if (!v.ok) throw new Error(v.reason);
              return giftTicket(c, ticket.id, to.trim() as Address, mode);
            },
            { toast: t('Ticket sent', '门票已送出'), tx: (r) => r.txHash },
          )
        }
      >
        {t('Give ticket', '送出门票')}
      </button>
      {run.busy && <Working />}
      <ErrorNote text={run.error} />
    </div>
  );
}

// ------------------------------------------------------------------ refund (with confirmation)

function Refund({ ticket, ev, mode, phase, onClose }: { ticket: TicketData; ev: EventData; mode: Mode; phase: TicketPhase; onClose: () => void }) {
  const t = useT();
  const { lang } = useLang();
  const { ctx } = useWallet();
  const run = useRun();
  const now = useNow();
  const amount = `${formatAmount(ticket.refundValue)} ${ev.symbol}`;
  const verdict = useQuery({ queryKey: ['previewRefund', ticket.id.toString()], queryFn: () => previewRefund(ticket.id) });
  const showGoesOn = phase !== 'cancelled' && phase !== 'ended';
  return (
    <div className="stack">
      <Stamp
        state={verdictOf(verdict)}
        allowed={t(`Refund available · ${amount}`, `可退款 · ${amount}`)}
        blocked={t('Not refundable right now', '现在不能退款')}
        blockedTone="calm"
        checking={t('Checking…', '正在检查…')}
        seal="escrow"
      />
      {verdict.data === false && (
        <>
          <p className="small">
            {ev.rules.voluntaryDeadline > 0 && now > ev.rules.voluntaryDeadline
              ? t(`Change-of-mind refunds closed ${fmtDateTime(ev.rules.voluntaryDeadline, lang)}. `, `无理由退款已于 ${fmtDateTime(ev.rules.voluntaryDeadline, lang)} 截止。`)
              : ''}
            {t(
              'Refunds open by themselves if the event is cancelled, moves far enough, or too few people get in. You can still sell the ticket or give it away if the rules allow.',
              '如果活动取消、大幅延期或入场人数不足，退款会自动开放。规则允许时，你仍可以转售或赠送这张票。',
            )}
          </p>
          <div className="sheet-actions">
            <button className="btn" onClick={onClose}>
              {t('Close', '关闭')}
            </button>
          </div>
        </>
      )}
      {verdict.data === true && (
        <>
          <p>
            <b>{t(`You get ${amount} back in your wallet.`, `${amount} 会退回你的钱包。`)}</b>{' '}
            {t('This ticket stops working: it is destroyed and can’t get anyone in.', '这张票会失效：它会被销毁，不能再用来入场。')}
          </p>
          {mode === 'gasless' && <Presign>{t('Your wallet will ask you to confirm the refund. It’s a signature, not a transaction: no gas.', '钱包会请你确认退款。这是签名，不是交易：无需 gas。')}</Presign>}
          <div className="sheet-actions">
            <button className="btn" onClick={onClose} disabled={run.busy}>
              {t('Keep my ticket', '保留门票')}
            </button>
            <button
              className={showGoesOn ? 'btn btn--danger' : 'btn btn--ink'}
              disabled={run.busy}
              onClick={() =>
                run.run(
                  async () => {
                    const c = await ctx();
                    if (!(await previewRefund(ticket.id))) throw new Error(t('Refunds are not open for this ticket right now.', '这张票现在不能退款。'));
                    const key = ticket.id.toString();
                    setRefunded(key, { amount });
                    try {
                      const r = await refundTicket(c, ticket.id, mode);
                      setRefunded(key, { amount, tx: r.txHash });
                      return r;
                    } catch (e) {
                      setRefunded(key);
                      throw e;
                    }
                  },
                  { toast: t('Refunded', '已退款'), tx: (r) => r.txHash },
                )
              }
            >
              {t(`Yes, refund ${amount}`, `确认退款 ${amount}`)}
            </button>
          </div>
          {run.busy && <Working />}
          <ErrorNote text={run.error} />
        </>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ onchain art

function OnchainArt({ id }: { id: bigint }) {
  const t = useT();
  const q = useQuery({
    queryKey: ['tokenURI', id.toString()],
    staleTime: 60_000,
    retry: false,
    queryFn: async () => {
      const uri = await publicClient.readContract({ ...ticketsContract(), functionName: 'tokenURI', args: [id] });
      const json = JSON.parse(uri.startsWith('data:application/json;base64,') ? new TextDecoder().decode(Uint8Array.from(atob(uri.slice(29)), (c) => c.charCodeAt(0))) : decodeURIComponent(uri.replace(/^data:application\/json[^,]*,/, '')));
      const image = typeof json.image === 'string' && json.image.startsWith('data:image/svg+xml') ? json.image : null;
      return image as string | null;
    },
  });
  if (!q.data) return null;
  return (
    <details className="panel" style={{ paddingBlock: '0.25rem' }}>
      <summary className="disclose">{t('Your ticket as stored on X Layer', '你存储在 X Layer 上的门票')}</summary>
      <img className="art" src={q.data} alt={t('Onchain ticket artwork', '链上门票图像')} style={{ margin: '0.5rem 0 1rem', width: '100%', maxWidth: 420 }} />
    </details>
  );
}
