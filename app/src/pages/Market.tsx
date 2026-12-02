import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { formatAmount, maxResaleCents } from '@fairpass/shared';
import { IS_LOCAL } from '../env';
import { useLang, useT } from '../i18n';
import { buyResale, previewResalePrice } from '../lib/actions';
import { isTestEvent, useListings, useNow, useTokenBalance, type EventData, type TicketData } from '../lib/data';
import { dateParts, fmtDateTime, sameAddr, short } from '../lib/format';
import { href, useRoute } from '../lib/router';
import { useWallet } from '../lib/wallet';
import { ErrorNote, ModeNote, Presign, TxLink, useMode, useRun, Working } from '../components/Flow';
import { ICheck } from '../components/Icons';
import { Sheet } from '../components/Sheet';
import { Stamp, verdictOf } from '../components/Stamp';
import { FirstTime, useConnectSheet } from '../components/Wallet';
import { FaucetButton } from '../components/Faucet';
import { catOf } from '../lib/venues';

interface Item {
  ticket: TicketData;
  event: EventData;
  seller: string;
}

export default function Market() {
  const t = useT();
  const q = useListings();
  const now = useNow();
  const [buying, setBuying] = useState<Item | null>(null);
  // Rehearsal ("[test] …") events stay off the public list; #/market?test=1 shows them too.
  const withTests = useRoute().query.get('test') === '1';
  const items = (q.data ?? []).filter((x) => x.event && x.event.schedule.start > now && (withTests || !isTestEvent(x.event))).sort((a, b) => a.event.schedule.start - b.event.schedule.start);
  return (
    <div className="wrap">
      <div className="page-head">
        <h1>{t('Resale', '转售')}</h1>
        <p>
          {t(
            'Fans selling tickets they can’t use. Every price here sits under the cap the organizer locked in, because the Resale chip refuses anything higher.',
            '这里是粉丝转让用不上的票。每个价格都在主办方锁定的上限以内，因为转售芯片会拒绝任何更高的价格。',
          )}
        </p>
      </div>
      {q.isLoading ? (
        <div className="grid grid--2">
          <div className="skeleton" />
          <div className="skeleton" />
        </div>
      ) : items.length === 0 ? (
        <div className="empty">
          <h2 style={{ fontSize: 'var(--fs-xl)' }}>{t('No tickets for resale right now', '目前没有转售的门票')}</h2>
          <p className="prose">
            {t(
              'Have a ticket you can’t use? Sell it from My tickets, up to the cap the organizer locked. Looking for one? New listings show up here.',
              '有用不上的票？在“我的票”中转售，价格不超过主办方锁定的上限。想买票？新的转售会出现在这里。',
            )}
          </p>
          <div className="row" style={{ justifyContent: 'center' }}>
            <a className="btn btn--primary" href={href('/me')}>
              {t('Sell from My tickets', '去“我的票”转售')}
            </a>
            <a className="btn" href={href('/events')}>
              {t('Browse events', '浏览活动')}
            </a>
          </div>
        </div>
      ) : (
        <div className="grid grid--2">
          {items.map((x) => (
            <Listing key={x.ticket.id.toString()} item={x} onBuy={() => setBuying(x)} />
          ))}
        </div>
      )}
      <Sheet open={!!buying} onClose={() => setBuying(null)} title={t('Buy this ticket', '购买这张票')}>
        {buying && <BuyResale item={buying} onClose={() => setBuying(null)} />}
      </Sheet>
    </div>
  );
}

function Listing({ item, onBuy }: { item: Item; onBuy: () => void }) {
  const t = useT();
  const { lang } = useLang();
  const { address } = useWallet();
  const { ticket, event: ev } = item;
  const d = dateParts(ev.schedule.start, lang);
  const max = BigInt(maxResaleCents(ev.rules.priceCents, ev.rules.capCode) ?? 0) * 10_000n;
  const withinCap = ticket.listedPrice <= max;
  const own = sameAddr(address, item.seller);
  return (
    <article className={`ticket ${catOf(ev)}`}>
      <div className="ticket__body">
        <a className="ticket__title" href={href(`/e/${ev.id}`)} style={{ textDecoration: 'none' }}>
          {ev.title}
        </a>
        <div className="ticket__meta">{fmtDateTime(ev.schedule.start, lang)}</div>
        <div className="receipt" style={{ marginTop: '0.3rem' }}>
          <div className="muted">
            <span>{t('Face value', '票面价')}</span>
            <span>
              {formatAmount(ev.price)} {ev.symbol}
            </span>
          </div>
          <div>
            <b>{t('Asking', '售价')}</b>
            <b>
              {formatAmount(ticket.listedPrice)} {ev.symbol}
            </b>
          </div>
        </div>
        {withinCap && (
          <span className="pill pill--go" style={{ justifySelf: 'start' }}>
            <ICheck width={14} height={14} /> {t('Within the locked cap', '在锁定上限内')}
          </span>
        )}
        <div className="row" style={{ marginTop: '0.4rem' }}>
          {own ? (
            <a className="btn btn--sm" href={href(`/me/${ticket.id}`)}>
              {t('Your listing', '你的挂单')}
            </a>
          ) : (
            <button className="btn btn--primary btn--sm" onClick={onBuy}>
              {t('Buy', '购买')}
            </button>
          )}
          <span className="xs muted num">
            {t('Seller', '卖家')} {short(item.seller)}
          </span>
        </div>
      </div>
      <div className="ticket__stub" aria-hidden="true">
        <span className="stub__small">{d.weekday}</span>
        <span className="stub__big">{d.day}</span>
        <span className="stub__mid">{d.month}</span>
        <span className="stub__small">No. {ticket.id.toString()}</span>
      </div>
    </article>
  );
}

function BuyResale({ item, onClose }: { item: Item; onClose: () => void }) {
  const t = useT();
  const { ticket, event: ev } = item;
  const { address, isConnected, ctx } = useWallet();
  const connect = useConnectSheet();
  const [mode, setMode, ok] = useMode();
  const run = useRun();
  const price = ticket.listedPrice;
  const verdict = useQuery({
    queryKey: ['previewResalePrice', ev.id.toString(), price.toString()],
    queryFn: () => previewResalePrice(ev.id, price),
  });
  const balance = useTokenBalance(ev.rules.token, address);
  const short_ = balance.data !== undefined && balance.data < price;

  if (run.phase === 'done')
    return (
      <div className="stack">
        <p className="note note--go">{t('The ticket is yours.', '这张票是你的了。')}</p>
        <TxLink hash={run.tx} />
        <a className="btn btn--primary" href={href(`/me/${ticket.id}`)} onClick={onClose}>
          {t('Open my ticket', '打开我的票')}
        </a>
      </div>
    );

  return (
    <div className="stack">
      <div>
        <b>{ev.title}</b>
        <p className="small muted">
          {t('Ticket', '票号')} No. {ticket.id.toString()}
        </p>
      </div>
      <Stamp
        state={verdictOf(verdict)}
        allowed={t('OK · within the locked cap', '可以 · 在锁定上限内')}
        blocked={t('Can’t be bought now', '现在不能购买')}
        checking={t('Checking…', '正在检查…')}
        note={verdict.data ? t('The organizer locked this cap when the event was created.', '这个上限是主办方在创建活动时锁定的。') : undefined}
        seal="resale"
      />
      <div className="receipt">
        <div>
          <span>{t('Ticket', '门票')}</span>
          <span>
            {formatAmount(price)} {ev.symbol}
          </span>
        </div>
        <div>
          <span>{t('Fees', '手续费')}</span>
          <span>{mode === 'gasless' ? t('0.00 (no gas)', '0.00（免 gas）') : t('a little OKB gas', '少量 OKB gas')}</span>
        </div>
        <div className="total">
          <span>{t('You pay', '你支付')}</span>
          <span>
            {formatAmount(price)} {ev.symbol}
          </span>
        </div>
      </div>
      {short_ && (
        <div className="note note--warn">
          {t(`You need ${formatAmount(price - balance.data!)} more ${ev.symbol}.`, `还差 ${formatAmount(price - balance.data!)} ${ev.symbol}。`)}
          {IS_LOCAL && t(' Fund the dev wallet from the wallet menu.', ' 可在钱包菜单中给开发钱包充值。')}
        </div>
      )}
      {short_ && <FaucetButton address={address} block />}
      {isConnected && verdict.data === true && !short_ && (
        <Presign>
          {mode === 'gasless'
            ? t(
                `Your wallet will ask you to approve paying ${formatAmount(price)} ${ev.symbol} to FairPass. It’s a signature, not a transaction: no gas.`,
                `钱包会请你批准向 FairPass 支付 ${formatAmount(price)} ${ev.symbol}。这是签名，不是交易：无需 gas。`,
              )
            : t('Your wallet will ask twice: allow the payment, then buy. Each needs a tiny bit of OKB for gas.', '钱包会请求两次：先授权付款，再购买。每次都需要极少量 OKB 作为 gas。')}
        </Presign>
      )}
      {!isConnected ? (
        <>
          <button className="btn btn--primary btn--block" onClick={connect.open}>
            {t('Connect a wallet to continue', '连接钱包以继续')}
          </button>
          <FirstTime />
        </>
      ) : (
        <button
          className="btn btn--primary btn--block"
          disabled={run.busy || verdict.data !== true || short_}
          onClick={() =>
            run.run(
              async () => {
                const c = await ctx();
                if (!(await previewResalePrice(ev.id, price))) throw new Error(t('This listing can’t be bought right now.', '这张转售票现在不能购买。'));
                return buyResale(c, ev, ticket.id, price, mode);
              },
              { toast: t('Ticket bought', '购票成功'), tx: (r) => r.txHash },
            )
          }
        >
          {t(`Pay ${formatAmount(price)} ${ev.symbol}`, `支付 ${formatAmount(price)} ${ev.symbol}`)}
        </button>
      )}
      {run.busy && <Working />}
      <ErrorNote text={run.error} />
      <ModeNote mode={mode} setMode={setMode} available={ok} />
      {connect.sheet}
    </div>
  );
}
