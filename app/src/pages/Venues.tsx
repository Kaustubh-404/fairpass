import { useState } from 'react';
import { useLang, useT } from '../i18n';
import { useNow } from '../lib/data';
import { href } from '../lib/router';
import { citiesOf, nextOpen, readCity, saveCity, useCatalog, venuesFrom } from '../lib/venues';
import { VenueCard } from '../components/Venue';

type ListKind = 'dining' | 'play';

/** Restaurants (dining) or courts and turfs (play): every booking follows rules locked on X Layer. */
export default function Venues({ kind }: { kind: ListKind }) {
  const t = useT();
  const { lang } = useLang();
  const now = useNow();
  const catalog = useCatalog();
  const [city, setCity] = useState(readCity);
  const [q, setQ] = useState('');
  const [openOnly, setOpenOnly] = useState(false);
  const all = venuesFrom(catalog.data ?? [], kind);
  const cities = citiesOf(all.flatMap((v) => v.slots));
  const needle = q.trim().toLowerCase();
  const list = all
    .filter((v) => !city || (v.city ?? '').toLowerCase() === city.toLowerCase())
    .filter((v) => !needle || [v.place.name, v.place.area, v.city, ...(v.place.tags ?? [])].join(' ').toLowerCase().includes(needle))
    .filter((v) => !openOnly || nextOpen(v.slots, now, 1).length > 0)
    .sort((a, b) => (nextOpen(b.slots, now, 1).length - nextOpen(a.slots, now, 1).length) || a.place.name.localeCompare(b.place.name));

  const copy =
    kind === 'dining'
      ? {
          title: t('Dining', '订餐厅'),
          lede: t(
            'Book a table with a small deposit. Cancel in time and it comes back; the restaurant only keeps it if you don’t show. Rules locked on X Layer.',
            '交一点押金订座。按时取消就全额退回；只有你没到，餐厅才留下押金。规则锁在 X Layer 上。',
          ),
          search: t('Restaurant, area or cuisine', '餐厅、区域或菜系'),
          empty: t('No restaurants taking bookings here yet.', '这里还没有接受预订的餐厅。'),
          cta: t('List your restaurant', '入驻你的餐厅'),
        }
      : {
          title: t('Play', '订场地'),
          lede: t(
            'Book a court or turf by the hour. Free cancellation until the cut-off, a full refund if it rains off, and you can pass a slot to a friend at cost.',
            '按小时订球场。截止前可免费取消，下雨取消全额退款，也可以按原价转给朋友。',
          ),
          search: t('Venue, area or sport', '场地、区域或运动'),
          empty: t('No courts taking bookings here yet.', '这里还没有可预订的场地。'),
          cta: t('List your venue', '入驻你的场地'),
        };

  return (
    <div className="wrap">
      <div className="page-head">
        <h1>{copy.title}</h1>
        <p>{copy.lede}</p>
      </div>
      <div className="stack" style={{ ['--gap' as string]: '0.75rem', marginBottom: '1.5rem' }}>
        <div className="search">
          <label htmlFor="q">{t('Search', '搜索')}</label>
          <input id="q" className="input" type="search" placeholder={copy.search} value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <div className="filters">
          <label htmlFor="city" className="sr-only">
            {t('City', '城市')}
          </label>
          <select
            id="city"
            className="select"
            value={city}
            onChange={(e) => {
              setCity(e.target.value);
              saveCity(e.target.value);
            }}
          >
            <option value="">{t('All cities', '所有城市')}</option>
            {cities.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
            {city && !cities.includes(city) && <option value={city}>{city}</option>}
          </select>
          <div className="seg" role="group" aria-label={t('Availability', '空位')}>
            <button aria-pressed={!openOnly} onClick={() => setOpenOnly(false)}>
              {t('All', '全部')}
            </button>
            <button aria-pressed={openOnly} onClick={() => setOpenOnly(true)}>
              {kind === 'dining' ? t('Tables free', '有空桌') : t('Courts free', '有空场')}
            </button>
          </div>
        </div>
      </div>
      {catalog.isLoading ? (
        <div className="grid grid--3">
          <div className="skeleton" />
          <div className="skeleton" />
          <div className="skeleton" />
        </div>
      ) : catalog.isError ? (
        <div className="empty">
          <p>{t('Could not reach X Layer. Check your connection and try again.', '无法连接 X Layer。请检查网络后重试。')}</p>
          <button className="btn" onClick={() => catalog.refetch()}>
            {t('Try again', '重试')}
          </button>
        </div>
      ) : list.length ? (
        <div className="grid grid--3">
          {list.map((v) => (
            <VenueCard key={v.key} v={v} now={now} />
          ))}
        </div>
      ) : (
        <div className="empty">
          <p>{needle || city || openOnly ? t('Nothing matches. Try another search or city.', '没有匹配的结果。换个关键词或城市试试。') : copy.empty}</p>
          <a className="btn btn--primary" href={href(`/list/${kind}`)}>
            {copy.cta}
          </a>
        </div>
      )}
      <p className="small muted" style={{ marginTop: '2rem' }} lang={lang}>
        {t('Run a place?', '经营场地？')} <a href={href(`/list/${kind}`)}>{copy.cta}</a>
      </p>
    </div>
  );
}
