import { formatAmount, tokenByAddress } from '@fairpass/shared';
import { useT } from '../i18n';
import { useStats } from '../lib/stats';

export default function Stats() {
  const t = useT();
  const s = useStats();
  return (
    <div className="wrap" style={{ maxWidth: 900 }}>
      <div className="page-head">
        <h1>{t('Public numbers', '公开数据')}</h1>
        <p>{t('Counted from FairPass events on X Layer. Anyone can recount them from the chain.', '统计自 X Layer 上的 FairPass 事件，任何人都可以从链上重新核算。')}</p>
      </div>
      {s.isLoading && <div className="skeleton" />}
      {s.isError && <p className="note note--stop">{t('Could not load the numbers.', '无法加载数据。')}</p>}
      {s.data?.source === 'relayer' && (
        <>
          <div className="statrow">
            {(
              [
                [s.data.data.distinctBuyers, t('different buyers', '位不同买家')],
                [s.data.data.ticketsIssued, t('tickets issued', '张票已发出')],
                [s.data.data.checkIns, t('check-ins', '次入场')],
                [s.data.data.events, t('events', '场活动')],
                [s.data.data.resales, t('resales under the cap', '笔上限内转售')],
                [s.data.data.refunds, t('refunds', '笔退款')],
                [s.data.data.gifts, t('gifts', '次赠送')],
              ] as const
            ).map(([n, l]) => (
              <div key={l}>
                <b>{n.toLocaleString()}</b>
                <span>{l}</span>
              </div>
            ))}
          </div>
          <section className="panel" style={{ marginTop: '1.25rem' }} aria-labelledby="vol">
            <h2 id="vol">{t('Volume', '交易额')}</h2>
            <dl className="kv" style={{ marginTop: '0.5rem' }}>
              {Object.entries(s.data.data.volume).map(([token, v]) => (
                <div key={token} style={{ display: 'contents' }}>
                  <dt>{tokenByAddress(token)?.symbol ?? token}</dt>
                  <dd>{formatAmount(BigInt(v))}</dd>
                </div>
              ))}
              {Object.keys(s.data.data.volume).length === 0 && <dt>{t('No sales yet.', '还没有销售。')}</dt>}
            </dl>
            <p className="xs muted" style={{ marginTop: '0.75rem' }}>
              {t('Primary sales plus resales. Synced to block', '首次售票加转售。同步至区块')} {s.data.data.syncedBlock}.
            </p>
          </section>
        </>
      )}
      {s.data?.source === 'chain' && (
        <>
          <div className="statrow statrow--3">
            <div>
              <b>{s.data.data.events.toLocaleString()}</b>
              <span>{t('events', '场活动')}</span>
            </div>
            <div>
              <b>{s.data.data.ticketsIssued.toLocaleString()}</b>
              <span>{t('tickets issued', '张票已发出')}</span>
            </div>
            <div>
              <b>{s.data.data.listings.toLocaleString()}</b>
              <span>{t('tickets for resale now', '张票正在转售')}</span>
            </div>
          </div>
          <p className="small muted" style={{ marginTop: '1rem' }}>
            {t('Read straight from the FairPass contract counters. The detailed indexer is not reachable from here.', '直接读取 FairPass 合约计数器。此处无法访问详细索引服务。')}
          </p>
        </>
      )}
    </div>
  );
}
