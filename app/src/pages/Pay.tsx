import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { formatAmount, parseAmount, tokenByAddress, type BillRecord } from '@fairpass/shared';
import type { Address } from 'viem';
import { TOKENS } from '../env';
import { useLang, useT } from '../i18n';
import { payBill } from '../lib/actions';
import { relayer } from '../lib/client';
import { useMyTickets, useNow, useRelayerUp, useTokenBalance } from '../lib/data';
import { sameAddr, short } from '../lib/format';
import { href, useRoute } from '../lib/router';
import { useWallet } from '../lib/wallet';
import { useVenue } from '../lib/venues';
import { ErrorNote, ModeNote, Presign, TxLink, useMode, useRun, Working } from '../components/Flow';
import { CopyButton } from '../components/Copy';
import { useConnectSheet } from '../components/Wallet';

const randomRef = (prefix: string) => {
  const b = crypto.getRandomValues(new Uint8Array(5));
  return `${prefix.slice(0, 20)}-${[...b].map((x) => x.toString(16).padStart(2, '0')).join('')}`;
};
const ceilDiv = (a: bigint, b: bigint) => (a + b - 1n) / b;
/** A share rounded up to the cent, so the shares never add up to less than the bill. */
const shareOf = (total: bigint, n: number) => ceilDiv(ceilDiv(total, BigInt(n)), 10_000n) * 10_000n;

function useBills(ref: string | undefined) {
  return useQuery({
    queryKey: ['bills', ref],
    enabled: !!ref,
    refetchInterval: 5000,
    queryFn: () => relayer.bills({ ref }),
  });
}

/** Pay a restaurant's bill (or your share of it) straight to its wallet. Plain stablecoin payment, no chip. */
export default function Pay({ organizer, placeId }: { organizer?: string; placeId?: string }) {
  const t = useT();
  const { lang } = useLang();
  const now = useNow();
  const { address, isConnected, ctx } = useWallet();
  const connect = useConnectSheet();
  const venue = useVenue(organizer, placeId);
  const v = venue.data ?? undefined;
  const [mode, setMode, gaslessOk] = useMode();
  const run = useRun();
  const [amount, setAmount] = useState('');
  const [people, setPeople] = useState(1);
  const [ref, setRef] = useState<string>();
  const token = tokenByAddress(v?.slots[0]?.rules.token ?? '') ?? TOKENS[0];
  const balance = useTokenBalance(token?.address, address);

  // A table deposit paid today at this restaurant, if the restaurant takes deposits off the bill.
  const mine = useMyTickets(address);
  const deposit = useMemo(() => {
    if (!v?.place.depositOffBill) return 0n;
    const hit = (mine.data ?? []).find(
      ({ ticket, event }) =>
        ticket.used &&
        event.meta.place?.id === placeId &&
        sameAddr(event.rules.organizer, organizer) &&
        Math.abs(now - event.schedule.start) < 6 * 3600,
    );
    return hit ? hit.event.price : 0n;
  }, [mine.data, v, placeId, organizer, now]);

  let bill = 0n;
  let bad = false;
  try {
    bill = amount.trim() ? parseAmount(amount) : 0n;
  } catch {
    bad = true;
  }
  const due = bill > deposit ? bill - deposit : 0n;
  const share = people > 1 ? shareOf(due, people) : due;
  const short_ = balance.data !== undefined && balance.data < share;

  if (venue.isLoading)
    return (
      <div className="wrap page-head">
        <div className="skeleton" style={{ minHeight: 240 }} />
      </div>
    );
  if (!v || v.kind !== 'dining' || !token)
    return (
      <div className="wrap page-head">
        <h1>{t('Restaurant not found', '找不到这家餐厅')}</h1>
        <p>
          <a className="btn" href={href('/dining')}>
            {t('Browse restaurants', '浏览餐厅')}
          </a>
        </p>
      </div>
    );

  const pay = () =>
    run.run(
      async () => {
        const c = await ctx();
        const r = ref ?? randomRef(v.place.id);
        setRef(r);
        return payBill(c, token, v.organizer, share, r, v.place.id, mode);
      },
      { toast: t('Paid', '已支付'), tx: (r) => r.txHash },
    );

  const splitLink =
    ref && people > 1
      ? `${location.origin}${location.pathname}${href(`/split/${v.organizer}/${v.place.id}/${ref}?total=${due}&n=${people}`)}`
      : undefined;

  return (
    <div className="wrap wrap--narrow">
      <div className="page-head">
        <h1>{t('Pay the bill', '买单')}</h1>
        <p>
          {v.place.name}
          {v.place.area ? ` · ${v.place.area}` : ''}
        </p>
      </div>
      {run.phase === 'done' ? (
        <section className="panel stack">
          <h2>{people > 1 ? t('Your share is paid', '你的份额已支付') : t('Bill paid', '已买单')}</h2>
          <p className="num">
            {formatAmount(share)} {token.symbol} → {v.place.name}
          </p>
          <TxLink hash={run.tx} />
          {splitLink && (
            <>
              <p>{t(`Send this link to the other ${people - 1}. Each pays their own share, no gas.`, `把这个链接发给另外 ${people - 1} 人。各付各的，免 gas。`)}</p>
              <div className="affix">
                <input className="input" readOnly value={splitLink} aria-label={t('Split link', 'AA 链接')} />
                <CopyButton text={splitLink} label={t('Copy link', '复制链接')} />
              </div>
              <a className="btn" href={href(`/split/${v.organizer}/${v.place.id}/${ref}?total=${due}&n=${people}`)}>
                {t('Watch who has paid', '查看谁已付款')}
              </a>
            </>
          )}
        </section>
      ) : (
        <section className="panel stack">
          <div className="field">
            <label htmlFor="bill">{t(`Bill amount (${token.symbol})`, `账单金额（${token.symbol}）`)}</label>
            <input
              id="bill"
              className="input num"
              inputMode="decimal"
              placeholder="0.00"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              aria-invalid={bad || undefined}
            />
          </div>
          <div className="spread">
            <span className="small" id="split-label">
              {t('Split between', 'AA 人数')}
            </span>
            <div className="qty" role="group" aria-labelledby="split-label">
              <button type="button" onClick={() => setPeople((n) => Math.max(1, n - 1))} disabled={people <= 1} aria-label={t('One fewer', '减少一人')}>
                −
              </button>
              <output aria-live="polite">{people}</output>
              <button type="button" onClick={() => setPeople((n) => Math.min(12, n + 1))} disabled={people >= 12} aria-label={t('One more', '增加一人')}>
                +
              </button>
            </div>
          </div>
          <div className="receipt">
            <div>
              <span>{t('Bill', '账单')}</span>
              <span>
                {formatAmount(bill)} {token.symbol}
              </span>
            </div>
            {deposit > 0n && (
              <div>
                <span>{t('Your table deposit', '订座押金')}</span>
                <span>
                  −{formatAmount(deposit)} {token.symbol}
                </span>
              </div>
            )}
            {people > 1 && (
              <div>
                <span>{t(`Split ${people} ways`, `${people} 人平摊`)}</span>
                <span>
                  {formatAmount(share)} {t('each', '每人')}
                </span>
              </div>
            )}
            <div>
              <span>{t('Fees', '手续费')}</span>
              <span>{mode === 'gasless' ? t('0.00 (no gas)', '0.00（免 gas）') : t('a little OKB gas', '少量 OKB gas')}</span>
            </div>
            <div className="total">
              <span>{t('You pay now', '你现在支付')}</span>
              <span>
                {formatAmount(share)} {token.symbol}
              </span>
            </div>
          </div>
          {deposit > 0n && <p className="xs muted">{t('The restaurant promised to take the deposit off the bill.', '餐厅承诺押金可抵扣账单。')}</p>}
          {short_ && share > 0n && <div className="note note--warn">{t(`You need ${formatAmount(share - balance.data!)} more ${token.symbol}.`, `还差 ${formatAmount(share - balance.data!)} ${token.symbol}。`)}</div>}
          {isConnected && share > 0n && !short_ && (
            <Presign>
              {mode === 'gasless'
                ? t(`Your wallet will ask you to approve paying ${formatAmount(share)} ${token.symbol} to ${v.place.name}. A signature, not a transaction: no gas.`, `钱包会请你批准向 ${v.place.name} 支付 ${formatAmount(share)} ${token.symbol}。这是签名，不是交易：无需 gas。`)
                : t('Your wallet will send one transfer. It needs a tiny bit of OKB for gas.', '钱包会发送一笔转账，需要极少量 OKB 作为 gas。')}
            </Presign>
          )}
          {!isConnected ? (
            <button className="btn btn--primary btn--block" onClick={connect.open}>
              {t('Connect a wallet to pay', '连接钱包以支付')}
            </button>
          ) : (
            <button className="btn btn--primary btn--block" disabled={run.busy || bad || share === 0n || short_} onClick={pay}>
              {people > 1 ? t(`Pay my share: ${formatAmount(share)} ${token.symbol}`, `支付我的份额：${formatAmount(share)} ${token.symbol}`) : t(`Pay ${formatAmount(share)} ${token.symbol}`, `支付 ${formatAmount(share)} ${token.symbol}`)}
            </button>
          )}
          {run.busy && <Working />}
          <ErrorNote text={run.error} />
          <ModeNote mode={mode} setMode={setMode} available={gaslessOk} />
          <p className="xs muted" lang={lang}>
            {t(`Paid straight to the restaurant’s wallet ${short(v.organizer)}. FairPass takes no cut of bills.`, `直接付到餐厅钱包 ${short(v.organizer)}。FairPass 不从账单中抽成。`)}
          </p>
        </section>
      )}
      {connect.sheet}
    </div>
  );
}

/** A shared bill: everyone opens the same link and pays their own share. */
export function Split({ organizer, placeId, refId }: { organizer?: string; placeId?: string; refId?: string }) {
  const t = useT();
  const route = useRoute();
  const { address, isConnected, ctx } = useWallet();
  const connect = useConnectSheet();
  const venue = useVenue(organizer, placeId);
  const v = venue.data ?? undefined;
  const relayerUp = useRelayerUp();
  const bills = useBills(refId);
  const [mode, setMode, gaslessOk] = useMode();
  const run = useRun();
  const total = /^\d{1,18}$/.test(route.query.get('total') ?? '') ? BigInt(route.query.get('total')!) : 0n;
  const n = Math.min(12, Math.max(2, Number(route.query.get('n')) || 2));
  const share = shareOf(total, n);
  const token = tokenByAddress(v?.slots[0]?.rules.token ?? '') ?? TOKENS[0];
  const paid: BillRecord[] = (bills.data ?? []).filter((b) => v && sameAddr(b.to, v.organizer));
  const paidSum = paid.reduce((s, b) => s + BigInt(b.value), 0n);
  const iPaid = !!address && paid.some((b) => sameAddr(b.from, address));
  const done = paid.length >= n || paidSum >= total;

  if (venue.isLoading)
    return (
      <div className="wrap page-head">
        <div className="skeleton" style={{ minHeight: 240 }} />
      </div>
    );
  if (!v || !token || !refId || total === 0n)
    return (
      <div className="wrap page-head">
        <h1>{t('This split link is incomplete', '这个 AA 链接不完整')}</h1>
        <p>{t('Ask whoever shared it to send it again.', '请分享者重新发送。')}</p>
      </div>
    );

  const pay = () =>
    run.run(async () => payBill(await ctx(), token, v.organizer as Address, share, refId, v.place.id, mode), {
      toast: t('Share paid', '份额已支付'),
      tx: (r) => r.txHash,
    });

  return (
    <div className="wrap wrap--narrow">
      <div className="page-head">
        <h1>{t('Split the bill', 'AA 买单')}</h1>
        <p>
          {v.place.name} · {t(`${formatAmount(total)} ${token.symbol} between ${n}`, `${formatAmount(total)} ${token.symbol}，${n} 人平摊`)}
        </p>
      </div>
      <section className="panel stack">
        <div className="splitbar" role="img" aria-label={t(`${paid.length} of ${n} shares paid`, `${n} 份中已付 ${paid.length} 份`)}>
          {Array.from({ length: n }, (_, i) => (
            <span key={i} data-paid={i < paid.length || undefined} />
          ))}
        </div>
        <p className="num">
          {t(`${paid.length} of ${n} paid · ${formatAmount(paidSum)} of ${formatAmount(total)} ${token.symbol}`, `已付 ${paid.length}/${n} · ${formatAmount(paidSum)}/${formatAmount(total)} ${token.symbol}`)}
        </p>
        {!relayerUp.data && <p className="xs muted">{t('Progress shows payments made through the gas-free service.', '进度只显示通过免 gas 服务完成的付款。')}</p>}
        {paid.length > 0 && (
          <dl className="kv">
            {paid.map((b) => (
              <div key={b.txHash} style={{ display: 'contents' }}>
                <dt className="mono-addr">{short(b.from)}</dt>
                <dd className="num">
                  {formatAmount(BigInt(b.value))} {token.symbol}
                </dd>
              </div>
            ))}
          </dl>
        )}
        {done ? (
          <div className="note note--go">{t('The whole bill is paid. Thanks!', '账单已全部付清。谢谢！')}</div>
        ) : iPaid || run.phase === 'done' ? (
          <div className="note note--go">{t('Your share is paid.', '你的份额已支付。')}</div>
        ) : !isConnected ? (
          <button className="btn btn--primary btn--block" onClick={connect.open}>
            {t('Connect a wallet to pay your share', '连接钱包支付你的份额')}
          </button>
        ) : (
          <button className="btn btn--primary btn--block" disabled={run.busy} onClick={pay}>
            {t(`Pay my share: ${formatAmount(share)} ${token.symbol}`, `支付我的份额：${formatAmount(share)} ${token.symbol}`)}
          </button>
        )}
        {run.busy && <Working />}
        <TxLink hash={run.tx} />
        <ErrorNote text={run.error} />
        <ModeNote mode={mode} setMode={setMode} available={gaslessOk} />
      </section>
      {connect.sheet}
    </div>
  );
}
