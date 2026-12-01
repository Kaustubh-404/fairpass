import { useMemo, useState } from 'react';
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
} from '../lib/actions';
import { tickets as ticketsContract, publicClient } from '../lib/client';
import { ticketStatus, useEvent, useNow, useTicket, type EventData, type TicketData } from '../lib/data';
import { fmtDateTime, isAddress40, sameAddr, short } from '../lib/format';
import { href, idParam } from '../lib/router';
import { useWallet } from '../lib/wallet';
import { ErrorNote, ModeNote, TxLink, useMode, useRun, Working } from '../components/Flow';
import { IGift, IRefund, ITag } from '../components/Icons';
import { QR } from '../components/QR';
import { Stamp, verdictOf } from '../components/Stamp';
import { useStatusLabel } from '../components/TicketCard';
import { useConnectSheet } from '../components/Wallet';

/** Tickets refunded in this session: the token is burned, so the page shows a receipt instead. */
const refunded = new Map<string, { tx: string; amount: string }>();

export default function TicketPage({ id }: { id?: string }) {
  const t = useT();
  const ticketId = idParam(id);
  const tq = useTicket(ticketId);
  const eq = useEvent(tq.data?.eventId);
  const done = ticketId !== undefined ? refunded.get(ticketId.toString()) : undefined;
  if (tq.isError && done)
    return (
      <div className="wrap page-head" style={{ maxWidth: 760 }}>
        <h1>{t('Refunded', '已退款')}</h1>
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

function TicketView({ ticket, ev }: { ticket: TicketData; ev: EventData }) {
  const t = useT();
  const { lang } = useLang();
  const now = useNow();
  const { address, isConnected } = useWallet();
  const connect = useConnectSheet();
  const mine = sameAddr(address, ticket.holder);
  const status = ticketStatus(ticket, ev);
  const label = useStatusLabel()(status);
  const resaleOpen = !ev.free && maxResaleCents(ev.rules.priceCents, ev.rules.capCode) !== null && now <= ev.schedule.start - ev.rules.resaleCutoff;

  return (
    <div className="wrap" style={{ maxWidth: 760 }}>
      <div className="page-head" style={{ paddingBottom: '0.75rem' }}>
        <a className="small" href={href('/me')}>
          {t('My tickets', '我的票')}
        </a>
      </div>
      <article className={`ticket ticket--v cat-${ev.meta.category ?? 'other'}${status === 'used' || status === 'cancelled' ? ' ticket--muted' : ''}`}>
        <div className="ticket__body" style={{ padding: '1.25rem' }}>
          <div className="spread">
            <span className={label.cls}>{label.text}</span>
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
            {!ev.free && (
              <>
                <dt>{t('Refund value', '可退金额')}</dt>
                <dd>
                  {formatAmount(ticket.refundValue)} {ev.symbol}
                </dd>
              </>
            )}
          </dl>
        </div>
        <div className="ticket__stub">
          {ev.rules.selfCheckIn ? <JoinOnline ticket={ticket} ev={ev} mine={mine} /> : <DoorPass ticket={ticket} ev={ev} mine={mine} />}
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

      {mine && (
        <div className="stack" style={{ marginTop: '1.5rem', ['--gap' as string]: '1rem' }}>
          {ticket.listedPrice > 0n ? (
            <CancelListing ticket={ticket} ev={ev} />
          ) : (
            !ticket.used && !ev.status.cancelled && !ev.free && resaleOpen && <Sell ticket={ticket} ev={ev} />
          )}
          {!ticket.used && !ev.status.cancelled && ev.rules.giftsAllowed && now <= ev.schedule.start - ev.rules.resaleCutoff && <Gift ticket={ticket} />}
          {!ev.free && !ticket.used && <Refund ticket={ticket} ev={ev} />}
          <OnchainArt id={ticket.id} />
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ door pass

function DoorPass({ ticket, ev, mine }: { ticket: TicketData; ev: EventData; mine: boolean }) {
  const t = useT();
  const { ctx } = useWallet();
  const run = useRun();
  const [pass, setPass] = useState<DoorPassSig | null>(null);
  const now = useNow(1000);
  if (ticket.used)
    return (
      <Stamp state="blocked" allowed="" blocked={t('Used at the door', '已入场')} note={t('Each ticket opens the door once.', '每张票只能入场一次。')} />
    );
  if (ev.status.cancelled) return <p className="small">{t('The event was cancelled. Refund it below.', '活动已取消，请在下方退款。')}</p>;
  if (!mine) return <p className="small">{t('Only the holder can show the door pass.', '只有持票人可以出示入场码。')}</p>;
  const left = pass ? Math.min(PASS_LIFETIME, Number(pass.validUntil) - now) : 0;
  const make = () =>
    run.run(async () => {
      const p = await signPass(await ctx(), ticket.id);
      setPass(p);
      return p;
    });
  if (pass && left > 0) {
    const payload = encodePass(pass.ticketId, pass.validUntil, pass.sig);
    const mm = Math.floor(left / 60);
    const ss = String(left % 60).padStart(2, '0');
    return (
      <div className="stack" style={{ width: '100%', ['--gap' as string]: '0.6rem' }} data-pass={payload}>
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
  return (
    <div className="stack" style={{ width: '100%', textAlign: 'center', ['--gap' as string]: '0.6rem' }}>
      <span className="stub__mid">{t('Door pass', '入场码')}</span>
      <p className="small">
        {pass
          ? t('Your pass expired. Make a fresh one: confirm in your wallet again (free, no gas).', '入场码已过期。请在钱包中再次确认以生成新的（免费，无需 gas）。')
          : t('Open this at the door. Confirm in your wallet to make a pass that works for 10 minutes. Free, no gas.', '到门口再打开。在钱包里确认后会生成 10 分钟内有效的入场码。免费，无需 gas。')}
      </p>
      <button className="btn btn--ink" disabled={run.busy} onClick={make}>
        {pass ? t('Refresh my door pass', '刷新入场码') : t('Show door pass', '显示入场码')}
      </button>
      {run.busy && <Working>{t('Confirm in your wallet…', '请在钱包中确认…')}</Working>}
      <ErrorNote text={run.error} />
    </div>
  );
}

function JoinOnline({ ticket, ev, mine }: { ticket: TicketData; ev: EventData; mine: boolean }) {
  const t = useT();
  const { lang } = useLang();
  const { ctx } = useWallet();
  const [mode, setMode, ok] = useMode();
  const run = useRun();
  const now = useNow(5000);
  const verdict = useQuery({ queryKey: ['previewDoor', ticket.id.toString()], queryFn: () => previewDoor(ticket.id), enabled: mine && !ticket.used });
  if (ticket.used)
    return (
      <div className="stack" style={{ textAlign: 'center', ['--gap' as string]: '0.6rem' }}>
        <Stamp state="allowed" allowed={t('You are checked in', '你已签到')} blocked="" />
        {ev.meta.link ? (
          <a className="btn btn--primary" href={ev.meta.link} target="_blank" rel="noreferrer noopener">
            {t('Open the event link', '打开活动链接')}
          </a>
        ) : (
          <p className="small">{t('The organizer has not shared a link yet.', '主办方还没有分享链接。')}</p>
        )}
      </div>
    );
  if (!mine) return <p className="small">{t('Only the holder can join.', '只有持票人可以加入。')}</p>;
  return (
    <div className="stack" style={{ width: '100%', textAlign: 'center', ['--gap' as string]: '0.6rem' }}>
      <span className="stub__mid">{t('Online event', '线上活动')}</span>
      <Stamp
        state={verdictOf(verdict)}
        allowed={t('Door chip: open', '入场芯片：开放')}
        blocked={t('Door chip: not open', '入场芯片：未开放')}
        note={verdict.data === false && now < ev.schedule.doorsOpen ? t(`Opens ${fmtDateTime(ev.schedule.doorsOpen, lang)}`, `${fmtDateTime(ev.schedule.doorsOpen, lang)} 开放`) : undefined}
      />
      <button
        className="btn btn--primary"
        disabled={run.busy || verdict.data !== true}
        onClick={() =>
          run.run(
            async () => {
              const c = await ctx();
              if (!(await previewDoor(ticket.id))) throw new Error(t('The Door chip said no: doors are not open.', '入场芯片拒绝：现在不在开放时间。'));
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
      <ModeNote mode={mode} setMode={setMode} available={ok} />
    </div>
  );
}

// ------------------------------------------------------------------ sell

function Sell({ ticket, ev }: { ticket: TicketData; ev: EventData }) {
  const t = useT();
  const { ctx } = useWallet();
  const [mode, setMode, ok] = useMode();
  const run = useRun();
  const maxCents = maxResaleCents(ev.rules.priceCents, ev.rules.capCode) ?? 0;
  const max = BigInt(maxCents) * 10_000n;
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
    <section className="panel stack" aria-labelledby="sell">
      <h2 id="sell" className="row">
        <ITag width={22} height={22} /> {t('Sell this ticket', '转售这张票')}
      </h2>
      <div className="field">
        <label htmlFor="sell-price">{t('Your price', '你的价格')}</label>
        <div className="affix">
          <input id="sell-price" className="input num" inputMode="decimal" autoComplete="off" value={text} onChange={(e) => setText(e.target.value)} />
          <span className="affix__tag">{ev.symbol}</span>
        </div>
        <span className="hint">
          {t(`The locked cap is ${formatAmount(max)} ${ev.symbol}. Nobody can sell above it.`, `锁定上限为 ${formatAmount(max)} ${ev.symbol}，任何人都不能高于此价出售。`)}
        </span>
      </div>
      <Stamp
        state={price === null ? 'idle' : verdictOf(verdict)}
        allowed={t('Resale chip: allowed', '转售芯片：允许')}
        blocked={t('Blocked by the Resale chip', '被转售芯片拦下')}
        idle={t('Enter a price', '请输入价格')}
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
      <button
        className="btn btn--primary btn--block"
        disabled={run.busy || verdict.data !== true || price === null}
        onClick={() =>
          run.run(
            async () => {
              const c = await ctx();
              if (!(await previewResalePrice(ev.id, price!))) throw new Error(t('The Resale chip said no to this price.', '转售芯片拒绝了这个价格。'));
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
      <TxLink hash={run.tx} />
      <ModeNote mode={mode} setMode={setMode} available={ok} />
    </section>
  );
}

function CancelListing({ ticket, ev }: { ticket: TicketData; ev: EventData }) {
  const t = useT();
  const { ctx } = useWallet();
  const [mode, setMode, ok] = useMode();
  const run = useRun();
  const split = resaleSplit(ticket.listedPrice, ev.rules.royaltyBps);
  return (
    <section className="panel stack" aria-labelledby="listed">
      <h2 id="listed" className="row">
        <ITag width={22} height={22} /> {t('Listed for resale', '转售中')}
      </h2>
      <p>
        {t(
          `Asking ${formatAmount(ticket.listedPrice)} ${ev.symbol}. If it sells you receive ${formatAmount(split.seller)} ${ev.symbol}, and the ticket moves to the buyer.`,
          `售价 ${formatAmount(ticket.listedPrice)} ${ev.symbol}。售出后你将收到 ${formatAmount(split.seller)} ${ev.symbol}，门票转给买家。`,
        )}
      </p>
      <div className="row">
        <a className="btn" href={href('/market')}>
          {t('See it on the market', '在市场中查看')}
        </a>
        <button
          className="btn btn--ink"
          disabled={run.busy}
          onClick={() => run.run(async () => cancelListing(await ctx(), ticket.id, mode), { toast: t('Listing cancelled', '已取消转售'), tx: (r) => r.txHash })}
        >
          {t('Cancel listing', '取消转售')}
        </button>
      </div>
      {run.busy && <Working />}
      <ErrorNote text={run.error} />
      <ModeNote mode={mode} setMode={setMode} available={ok} />
    </section>
  );
}

// ------------------------------------------------------------------ gift

function Gift({ ticket }: { ticket: TicketData }) {
  const t = useT();
  const { ctx } = useWallet();
  const [mode, setMode, ok] = useMode();
  const run = useRun();
  const [to, setTo] = useState('');
  const valid = isAddress40(to);
  const verdict = useQuery({
    queryKey: ['previewGift', ticket.id.toString(), to.toLowerCase()],
    enabled: valid,
    queryFn: () => previewGift(ticket.holder, ticket.id, to.trim() as Address),
  });
  return (
    <section className="panel stack" aria-labelledby="gift">
      <h2 id="gift" className="row">
        <IGift width={22} height={22} /> {t('Give to a friend', '送给朋友')}
      </h2>
      <p className="small muted">
        {t('Free, and the ticket moves straight to their wallet. Your door pass stops working.', '免费，门票直接转到对方钱包。你的入场码会失效。')}
        {ticket.listedPrice > 0n && t(' Your resale listing is removed.', ' 你的转售挂单会被撤下。')}
      </p>
      <div className="field">
        <label htmlFor="gift-to">{t('Their X Layer address', '对方的 X Layer 地址')}</label>
        <input
          id="gift-to"
          className="input num"
          placeholder="0x…"
          autoComplete="off"
          spellCheck={false}
          value={to}
          onChange={(e) => setTo(e.target.value)}
          aria-invalid={to.length > 0 && !valid}
        />
        {to.length > 0 && !valid && <span className="err">{t('That is not an address (0x followed by 40 characters).', '这不是有效地址（0x 加 40 个字符）。')}</span>}
      </div>
      {valid && (
        <Stamp
          state={verdictOf({ data: verdict.data?.ok, isFetching: verdict.isFetching })}
          allowed={t('Resale chip: gift allowed', '转售芯片：允许赠送')}
          blocked={t('Gift blocked', '赠送被拒绝')}
          note={verdict.data && !verdict.data.ok ? verdict.data.reason : undefined}
        />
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
      <ModeNote mode={mode} setMode={setMode} available={ok} />
    </section>
  );
}

// ------------------------------------------------------------------ refund

function Refund({ ticket, ev }: { ticket: TicketData; ev: EventData }) {
  const t = useT();
  const { lang } = useLang();
  const { ctx } = useWallet();
  const [mode, setMode, ok] = useMode();
  const run = useRun();
  const now = useNow();
  const verdict = useQuery({ queryKey: ['previewRefund', ticket.id.toString()], queryFn: () => previewRefund(ticket.id) });
  return (
    <section className="panel stack" aria-labelledby="refund">
      <h2 id="refund" className="row">
        <IRefund width={22} height={22} /> {t('Refund', '退款')}
      </h2>
      <Stamp
        state={verdictOf(verdict)}
        allowed={t(`Escrow chip: refund ${formatAmount(ticket.refundValue)} ${ev.symbol}`, `托管芯片：可退 ${formatAmount(ticket.refundValue)} ${ev.symbol}`)}
        blocked={t('Escrow chip: not refundable now', '托管芯片：现在不可退款')}
        checking={t('Asking the Escrow chip…', '正在询问托管芯片…')}
      />
      {verdict.data === false && (
        <p className="small muted">
          {ev.rules.voluntaryDeadline > 0 && now > ev.rules.voluntaryDeadline
            ? t(`Change-of-mind refunds closed ${fmtDateTime(ev.rules.voluntaryDeadline, lang)}. `, `无理由退款已于 ${fmtDateTime(ev.rules.voluntaryDeadline, lang)} 截止。`)
            : ''}
          {t(
            'Refunds open automatically if the event is cancelled, moves far enough, or too few people get in. You can still sell or give the ticket away if the rules allow.',
            '如果活动取消、大幅延期或入场人数不足，退款会自动开放。规则允许时，你仍可以转售或赠送这张票。',
          )}
        </p>
      )}
      {verdict.data === true && (
        <>
          <p className="small">
            {t(
              `You get ${formatAmount(ticket.refundValue)} ${ev.symbol} back and the ticket is destroyed.`,
              `你将拿回 ${formatAmount(ticket.refundValue)} ${ev.symbol}，这张票会被销毁。`,
            )}
          </p>
          <button
            className="btn btn--primary btn--block"
            disabled={run.busy}
            onClick={() =>
              run.run(
                async () => {
                  const c = await ctx();
                  if (!(await previewRefund(ticket.id))) throw new Error(t('The Escrow chip said no.', '托管芯片拒绝了。'));
                  const r = await refundTicket(c, ticket.id, mode);
                  refunded.set(ticket.id.toString(), { tx: r.txHash, amount: `${formatAmount(ticket.refundValue)} ${ev.symbol}` });
                  return r;
                },
                { toast: t('Refunded', '已退款'), tx: (r) => r.txHash },
              )
            }
          >
            {t(`Refund ${formatAmount(ticket.refundValue)} ${ev.symbol}`, `退款 ${formatAmount(ticket.refundValue)} ${ev.symbol}`)}
          </button>
          {run.busy && <Working />}
          <ErrorNote text={run.error} />
          <ModeNote mode={mode} setMode={setMode} available={ok} />
        </>
      )}
      {run.phase === 'done' && (
        <p className="note note--go">
          {t('Refunded. The money is back in your wallet.', '已退款，钱已回到你的钱包。')} <TxLink hash={run.tx} />
        </p>
      )}
    </section>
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
    <details className="panel">
      <summary style={{ cursor: 'pointer', fontWeight: 700 }}>{t('Your ticket as stored on X Layer', '你存储在 X Layer 上的门票')}</summary>
      <img className="art" src={q.data} alt={t('Onchain ticket artwork', '链上门票图像')} style={{ marginTop: '0.75rem', width: '100%', maxWidth: 420 }} />
    </details>
  );
}
