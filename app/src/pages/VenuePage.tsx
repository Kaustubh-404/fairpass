import { useEffect, useState } from 'react';
import { describeSlot, explorerAddress, formatAmount } from '@fairpass/shared';
import { useLang, useT } from '../i18n';
import { saleState, useNow } from '../lib/data';
import { short } from '../lib/format';
import { href, useRoute } from '../lib/router';
import { dayStart, slotLeft, timeLabel, dayLabel, upcomingSlots, useVenue } from '../lib/venues';
import { KIND_CLASS, SlotPicker } from '../components/Venue';
import { BuyPanel, EnforcedBy, RuleGroups } from './EventPage';

/** A restaurant or court: pick a day and a time, read the locked rules, book. */
export default function VenuePage({ organizer, placeId }: { organizer?: string; placeId?: string }) {
  const t = useT();
  const { lang } = useLang();
  const now = useNow(15_000);
  const route = useRoute();
  const q = useVenue(organizer, placeId);
  const v = q.data ?? undefined;
  const slots = v ? upcomingSlots(v.slots, now) : [];
  const wanted = route.query.get('slot');
  const [selected, setSelected] = useState<bigint | undefined>(wanted && /^\d+$/.test(wanted) ? BigInt(wanted) : undefined);
  const [day, setDay] = useState<number>();
  const slot = slots.find((s) => s.id === selected);

  // Open on the day of a linked slot, else the first day with a free time.
  useEffect(() => {
    if (day !== undefined || !slots.length) return;
    const linked = slots.find((s) => s.id === selected);
    const firstFree = slots.find((s) => saleState(s, now) === 'open' && slotLeft(s) > 0);
    setDay(dayStart((linked ?? firstFree ?? slots[0]).schedule.start));
  }, [slots, selected, day, now]);

  useEffect(() => {
    if (v) document.title = `${v.place.name} · FairPass`;
  }, [v]);

  if (q.isLoading)
    return (
      <div className="wrap page-head">
        <div className="skeleton" style={{ minHeight: 280 }} />
      </div>
    );
  if (!v)
    return (
      <div className="wrap page-head">
        <h1>{t('Venue not found', '找不到这个场地')}</h1>
        <p>{t('This venue has no bookable times on X Layer.', '这个场地在 X Layer 上没有可预订的时间。')}</p>
        <p>
          <a className="btn" href={href('/dining')}>
            {t('Browse restaurants', '浏览餐厅')}
          </a>
        </p>
      </div>
    );

  const dining = v.kind === 'dining';
  const unit = dining ? { one: 'table', many: 'tables', zhUnit: '桌' } : { one: 'court', many: 'courts', zhUnit: '片' };
  return (
    <div className="wrap">
      <header className={`venuehead ${KIND_CLASS[v.kind]}`}>
        <div className="venuehead__kind">{dining ? t('Restaurant', '餐厅') : t('Courts & turfs', '球场')}</div>
        <h1>{v.place.name}</h1>
        <p className="venuehead__facts">
          {[v.place.area, v.city].filter(Boolean).join(', ')}
          {v.place.tags?.length ? <> · {v.place.tags.join(' · ')}</> : null}
          {dining && v.place.costForTwo ? <> · {t(`about ${v.place.costForTwo} for two`, `两人约 ${v.place.costForTwo}`)}</> : null}
        </p>
        {v.place.about && <p className="venuehead__about">{v.place.about}</p>}
        <p className="xs muted">
          {t('Run by', '经营者')}{' '}
          <a className="mono-addr" href={explorerAddress(v.organizer)} target="_blank" rel="noreferrer noopener">
            {short(v.organizer)}
          </a>
        </p>
      </header>

      <div className="evgrid">
        <div className="evgrid__main stack" style={{ ['--gap' as string]: '1.25rem' }}>
          <section className="panel stack" aria-labelledby="when">
            <h2 id="when">{dining ? t('Pick a time', '选择时间') : t('Pick a slot', '选择时段')}</h2>
            <SlotPicker
              slots={slots}
              now={now}
              day={day}
              onDay={(d) => {
                setDay(d);
                setSelected(undefined);
              }}
              selected={selected}
              onSelect={setSelected}
              unit={unit}
            />
          </section>
          {slot && (
            <section className="panel" aria-labelledby="slot-rules">
              <h2 id="slot-rules">
                {t('Locked rules for', '锁定规则：')} {dayLabel(dayStart(slot.schedule.start), now, lang)} {timeLabel(slot.schedule.start, lang)}
              </h2>
              <RuleGroups lines={describeSlot(v.kind, { ...slot.rules, ...slot.schedule }, slot.symbol || 'USD', lang, !!v.place.depositOffBill)} />
              <EnforcedBy />
            </section>
          )}
          {dining && (
            <section className="panel panel--flat spread" aria-label={t('Pay the bill', '买单')}>
              <span className="small">{t('Eating here now? Pay or split the bill from your phone.', '正在这里用餐？用手机买单或 AA。')}</span>
              <a className="btn btn--sm" href={href(`/pay/${v.organizer}/${v.place.id}`)}>
                {t('Pay the bill', '买单')}
              </a>
            </section>
          )}
        </div>
        <aside className="evgrid__side" aria-label={dining ? t('Book a table', '订座') : t('Book a court', '订场')}>
          {slot ? (
            <BuyPanel
              key={slot.id.toString()}
              ev={slot}
              st={saleState(slot, now)}
              heading={dining ? t('Book this table', '预订这张桌') : t('Book this slot', '预订这个时段')}
            />
          ) : (
            <section className="panel stack">
              <h2>{dining ? t('Book a table', '订座') : t('Book a court', '订场')}</h2>
              <p className="small muted">
                {dining
                  ? t('Pick a time to see the deposit and the rules that protect it.', '选择时间，查看押金和保护押金的规则。')
                  : t('Pick a slot to see the price and the rules.', '选择时段，查看价格和规则。')}
              </p>
              {slots[0] && (
                <p className="num">
                  {dining ? t('Deposit', '押金') : t('From', '起价')} {formatAmount(slots[0].price)} {slots[0].symbol}
                </p>
              )}
            </section>
          )}
        </aside>
      </div>
    </div>
  );
}
