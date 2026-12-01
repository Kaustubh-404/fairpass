import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { formatAmount, maxResaleCents } from '@fairpass/shared';
import { IS_LOCAL } from '../env';
import { useLang, useT } from '../i18n';
import { buyResale, previewResalePrice } from '../lib/actions';
import { useListings, useNow, useTokenBalance, type EventData, type TicketData } from '../lib/data';
import { dateParts, fmtDateTime, sameAddr, short } from '../lib/format';
import { href } from '../lib/router';
import { useWallet } from '../lib/wallet';
import { ErrorNote, ModeNote, TxLink, useMode, useRun, Working } from '../components/Flow';
import { ICheck } from '../components/Icons';
import { Sheet } from '../components/Sheet';
import { Stamp, verdictOf } from '../components/Stamp';
import { useConnectSheet } from '../components/Wallet';
import { FaucetButton } from '../components/Faucet';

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
  const items = (q.data ?? []).filter((x) => x.event && x.event.schedule.start > now).sort((a, b) => a.event.schedule.start - b.event.schedule.start);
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
          <p>{t('No tickets for resale right now.', '目前没有转售的门票。')}</p>
          <a className="btn" href={href('/events')}>
            {t('Browse events', '浏览活动')}
          </a>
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
    <article className={`ticket cat-${ev.meta.category ?? 'other'}`}>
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
        allowed={t('Resale chip: allowed', '转售芯片：允许')}
        blocked={t('Blocked by the Resale chip', '被转售芯片拦下')}
        checking={t('Asking the Resale chip…', '正在询问转售芯片…')}
        note={verdict.data ? t('This price is within the cap locked by the organizer.', '这个价格在主办方锁定的上限以内。') : undefined}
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
      {!isConnected ? (
        <button className="btn btn--primary btn--block" onClick={connect.open}>
          {t('Connect a wallet to continue', '连接钱包以继续')}
        </button>
      ) : (
        <button
          className="btn btn--primary btn--block"
          disabled={run.busy || verdict.data !== true || short_}
          onClick={() =>
            run.run(
              async () => {
                const c = await ctx();
                if (!(await previewResalePrice(ev.id, price))) throw new Error(t('The Resale chip said no.', '转售芯片拒绝了。'));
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
