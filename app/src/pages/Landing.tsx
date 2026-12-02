import { useMemo, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { formatAmount, maxResaleCents, parseAmount } from '@fairpass/shared';
import { IS_TESTNET, PAY_SYMBOL } from '../env';
import { useT } from '../i18n';
import { previewResalePrice } from '../lib/actions';
import { isTestEvent, useNow, type EventData } from '../lib/data';
import { citiesOf, filmsFrom, inCity, isPlainEvent, nextOpen, readCity, saveCity, upcomingSlots, useCatalog, venuesFrom } from '../lib/venues';
import { FilmCard, VenueCard } from '../components/Venue';
import { IDining, IEvents, IFilm, IPlay } from '../components/Icons';
import { href } from '../lib/router';
import { useStats } from '../lib/stats';
import { EventTicket } from '../components/EventTicket';
import { Stamp, type VerdictState } from '../components/Stamp';
import { Spinner } from '../components/Spinner';

export function Landing() {
  const t = useT();
  const now = useNow();
  const events = useCatalog();
  const listed = (events.data ?? []).filter((e) => !isTestEvent(e) && isPlainEvent(e));
  const upcoming = listed.filter((e) => e.schedule.end > now && !e.status.cancelled).sort((a, b) => a.schedule.start - b.schedule.start);
  const sample = listed.find(
    (e) => !e.free && !e.status.cancelled && e.rules.capCode >= 1 && e.rules.capCode <= 6 && now < e.schedule.start - e.rules.resaleCutoff - 3600,
  );
  return (
    <>
      <section className="wrap hero">
        <div>
          <h1 className="hero__title">
            <span>{t('No scalpers.', '没有黄牛。')}</span>
            <span>{t('Refunds if it’s cancelled or moved.', '取消或改期，可以退款。')}</span>
            <span>{t('Zero booking fees.', '零订票费。')}</span>
          </h1>
          <p className="hero__lede">
            {t(
              'Ticket rules locked into chips that even the organizer can’t change.',
              '票务规则锁进芯片，连主办方自己都改不了。',
            )}
          </p>
          <div className="row hero__cta">
            <a className="btn btn--primary" href={href('/events')}>
              {t('Find an event', '找活动')}
            </a>
            <a className="btn" href={href('/create')}>
              {t('Sell tickets for your event', '为你的活动卖票')}
            </a>
          </div>
          <p className="hero__org">
            {t('Organizers pay 1% of the payout, after the show.', '主办方在活动结束后支付结算款的 1%。')}
          </p>
        </div>
        <ScalperDemo sample={sample} loading={events.isLoading} />
      </section>

      <GoOut />

      <StatStrip />

      <section className="wrap section" aria-labelledby="how">
        <div className="section__head">
          <h2 id="how">{t('How it works', '怎么运作')}</h2>
          <a href={href('/verify')}>{t('Check the chips yourself', '自己验证芯片')}</a>
        </div>
        <ol className="steps">
          <li>
            <span className="steps__n">1</span>
            <h3>{t('You buy a ticket', '你买票')}</h3>
            <p>
              {IS_TESTNET
                ? t(`Pay in test dollars (${PAY_SYMBOL}) and just confirm in your wallet. No gas, no extra fees.`, `用测试美元（${PAY_SYMBOL}）支付，只需在钱包里确认。无 gas，无额外费用。`)
                : t(`Pay in US dollars (${PAY_SYMBOL}) and just confirm in your wallet. No gas, no extra fees.`, `用美元（${PAY_SYMBOL}）支付，只需在钱包里确认。无 gas，无额外费用。`)}
            </p>
          </li>
          <li>
            <span className="steps__n">2</span>
            <h3>{t('The rules are locked in chips', '规则锁在芯片里')}</h3>
            <p>{t('Resale cap, refunds and payout are public logic circuits on X Layer. Nobody can edit them.', '转售上限、退款、结算都是 X Layer 上公开的逻辑电路，谁都改不了。')}</p>
          </li>
          <li>
            <span className="steps__n">3</span>
            <h3>{t('Your phone opens the door', '手机就是门票')}</h3>
            <p>{t('Make a QR pass at the door. Each ticket gets in once, and a screenshot stops working within minutes.', '到门口生成二维码。每张票只能入场一次，截图几分钟后就会失效。')}</p>
          </li>
          <li>
            <span className="steps__n">4</span>
            <h3>{t('The organizer is paid after the show', '演出结束后主办方才收款')}</h3>
            <p>{t('Ticket money waits in escrow until the show is over. If it is cancelled, everyone can take a full refund.', '票款托管到活动结束。如果活动取消，每个人都能全额退款。')}</p>
          </li>
        </ol>
      </section>

      <section className="wrap section" aria-labelledby="upcoming">
        <div className="section__head">
          <h2 id="upcoming">{t('Coming up', '即将开始')}</h2>
          <a href={href('/events')}>{t('All events', '全部活动')}</a>
        </div>
        {events.isLoading ? (
          <div className="grid grid--3">
            <div className="skeleton" />
            <div className="skeleton" />
            <div className="skeleton" />
          </div>
        ) : upcoming.length ? (
          <div className="grid grid--3">
            {upcoming.slice(0, 6).map((e) => (
              <EventTicket key={e.id.toString()} ev={e} now={now} />
            ))}
          </div>
        ) : (
          <div className="empty">
            <p>{t('No upcoming events yet. Be the first to put one on sale.', '还没有即将开始的活动。来当第一个开售的人吧。')}</p>
            <a className="btn btn--primary" href={href('/create')}>
              {t('Create an event', '创建活动')}
            </a>
          </div>
        )}
      </section>
    </>
  );
}

const STATIC = { title: 'Night Market Sessions', faceCents: 4000, capCode: 4, symbol: PAY_SYMBOL };

/** "Scalper blocked": try a resale price on a real event; the Resale chip answers live. */
function ScalperDemo({ sample, loading }: { sample?: EventData; loading: boolean }) {
  const t = useT();
  const face = sample ? sample.rules.priceCents : STATIC.faceCents;
  const capCode = sample ? sample.rules.capCode : STATIC.capCode;
  const symbol = sample ? sample.symbol : STATIC.symbol;
  const maxCents = maxResaleCents(face, capCode) ?? face;
  const [text, setText] = useState('');
  const value = text || ((face * 2) / 100).toFixed(2);
  const price = useMemo(() => {
    try {
      return parseAmount(value);
    } catch {
      return null;
    }
  }, [value]);
  const live = useQuery({
    queryKey: ['demoVerdict', sample?.id.toString(), price?.toString()],
    enabled: !!sample && price !== null,
    queryFn: () => previewResalePrice(sample!.id, price!),
  });
  let state: VerdictState;
  if (price === null) state = 'idle';
  else if (sample) state = live.data === undefined ? 'checking' : live.data ? 'allowed' : 'blocked';
  else state = price > 0n && price <= BigInt(maxCents) * 10_000n ? 'allowed' : 'blocked';

  const cap = formatAmount(BigInt(maxCents) * 10_000n);
  return (
    <section className="demo" aria-labelledby="demo-title">
      <div className="ticket cat-concert">
        <div className="ticket__body">
          <span className="small muted" id="demo-title">
            {sample ? t('Try it: a live ticket on X Layer', '试试看：X Layer 上的真实门票') : t('Try it: an example ticket', '试试看：示例门票')}
          </span>
          <div className="ticket__title">{sample ? sample.title : STATIC.title}</div>
          <div className="receipt" style={{ marginTop: '0.2rem' }}>
            <div>
              <span>{t('Face value', '票面价')}</span>
              <b>
                {formatAmount(BigInt(face) * 10_000n)} {symbol}
              </b>
            </div>
            <div>
              <span>{t('Resale cap, locked', '转售上限（已锁定）')}</span>
              <b>
                {formatAmount(BigInt(maxCents) * 10_000n)} {symbol}
              </b>
            </div>
          </div>
        </div>
        <div className="ticket__stub" aria-hidden="true">
          <span className="stub__small">{t('Admit', '入场')}</span>
          <span className="stub__big">1</span>
        </div>
      </div>
      <form className="demo__form" onSubmit={(e) => e.preventDefault()}>
        <div className="demo__row">
          <label htmlFor="demo-price">{t('Try to resell it for', '试试以这个价格转售')}</label>
          <div className="affix">
            <input
              id="demo-price"
              className="input num"
              inputMode="decimal"
              autoComplete="off"
              value={value}
              onChange={(e) => setText(e.target.value)}
            />
            <span className="affix__tag">{symbol}</span>
          </div>
        </div>
        <div className="demo__verdict">
          {loading ? (
            <Spinner />
          ) : (
            <Stamp
              state={state}
              allowed={t(`Allowed · within the ${cap} cap`, `允许 · 在 ${cap} 上限内`)}
              blocked={price !== null && price > BigInt(maxCents) * 10_000n ? t(`Too high · max ${cap}`, `太高 · 最高 ${cap}`) : t('Not allowed now', '现在不允许')}
              checking={t('Checking…', '正在检查…')}
              idle={t('Enter a price', '请输入价格')}
              seal="resale"
              sealNote={sample ? undefined : t('same rule as the Resale chip, worked out here', '与转售芯片相同的规则，在本地计算')}
            />
          )}
        </div>
      </form>
      <p className="demo__why">
        {t(
          `The organizer locked the cap at ${cap} ${symbol} when the event was created. Nobody can raise it, not even them, so scalping doesn’t pay.`,
          `主办方在创建活动时把上限锁定在 ${cap} ${symbol}。谁都不能提高它，包括主办方自己，所以炒票无利可图。`,
        )}
      </p>
    </section>
  );
}

function StatStrip() {
  const t = useT();
  const s = useStats();
  if (!s.data) return null;
  const items =
    s.data.source === 'relayer'
      ? [
          [s.data.data.ticketsIssued, t('tickets issued', '张票已发出')],
          [s.data.data.distinctBuyers, t('different buyers', '位不同买家')],
          [s.data.data.checkIns, t('doors opened', '次入场')],
          [s.data.data.refunds, t('refunds paid', '笔退款')],
        ]
      : [
          [s.data.data.events, t('events', '场活动')],
          [s.data.data.ticketsIssued, t('tickets issued', '张票已发出')],
          [s.data.data.listings, t('tickets for resale', '张票在转售')],
        ];
  return (
    <section className="wrap" aria-label={t('Live numbers', '实时数据')}>
      <div className={items.length === 3 ? 'statrow statrow--3' : 'statrow'}>
        {items.map(([n, l]) => (
          <div key={String(l)}>
            <b>{Number(n).toLocaleString()}</b>
            <span>{l}</span>
          </div>
        ))}
      </div>
    </section>
  );
}

/** District-style discovery: pick a city, then events, tables, courts and films, all on locked rules. */
function GoOut() {
  const t = useT();
  const now = useNow();
  const catalog = useCatalog();
  const [city, setCity] = useState(readCity);
  const all = (catalog.data ?? []).filter((e) => !isTestEvent(e));
  const cities = citiesOf(all);
  const here = all.filter((e) => inCity(e, city));
  const dining = venuesFrom(here, 'dining').filter((v) => nextOpen(v.slots, now, 1).length);
  const play = venuesFrom(here, 'play').filter((v) => nextOpen(v.slots, now, 1).length);
  const films = filmsFrom(here).filter((f) => upcomingSlots(f.shows, now).length);
  const weekEnd = now + 7 * 86_400;
  const thisWeek = here
    .filter((e) => isPlainEvent(e) && !e.status.cancelled && e.schedule.end > now && e.schedule.start < weekEnd)
    .sort((a, b) => a.schedule.start - b.schedule.start);
  const tiles = [
    { to: '/events', cls: 'cat-events', icon: IEvents, title: t('Events', '活动'), sub: t('No scalpers, real refunds', '没有黄牛，退款有保障') },
    { to: '/dining', cls: 'cat-dining', icon: IDining, title: t('Dining', '订餐'), sub: t('Deposits that come back', '押金可以退') },
    { to: '/play', cls: 'cat-play', icon: IPlay, title: t('Play', '运动'), sub: t('Courts by the hour', '按小时订场') },
    { to: '/movies', cls: 'cat-movie', icon: IFilm, title: t('Movies', '电影'), sub: t('Pick your seats', '自选座位') },
  ];
  return (
    <section className="wrap section" aria-labelledby="goout">
      <div className="section__head">
        <h2 id="goout">{t('Go out', '出去玩')}</h2>
        <div className="citybar">
          <label htmlFor="home-city" className="small">
            {t('City', '城市')}
          </label>
          <select
            id="home-city"
            className="select"
            value={city}
            onChange={(e) => {
              setCity(e.target.value);
              saveCity(e.target.value);
            }}
          >
            <option value="">{t('Everywhere', '所有城市')}</option>
            {cities.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
            {city && !cities.includes(city) && <option value={city}>{city}</option>}
          </select>
        </div>
      </div>
      <nav className="goout" aria-label={t('What to do', '玩什么')}>
        {tiles.map((x) => (
          <a key={x.to} className={x.cls} href={href(x.to)}>
            <x.icon />
            <b>{x.title}</b>
            <span>{x.sub}</span>
          </a>
        ))}
      </nav>

      {catalog.isLoading ? (
        <div className="grid grid--3" style={{ marginTop: '1.5rem' }}>
          <div className="skeleton" />
          <div className="skeleton" />
          <div className="skeleton" />
        </div>
      ) : (
        <>
          {thisWeek.length > 0 && (
            <Rail title={t('This week', '本周')} more={{ to: '/events', label: t('All events', '全部活动') }}>
              {thisWeek.slice(0, 6).map((e) => (
                <EventTicket key={e.id.toString()} ev={e} now={now} />
              ))}
            </Rail>
          )}
          {dining.length > 0 && (
            <Rail title={t('Book a table', '订座')} more={{ to: '/dining', label: t('All restaurants', '全部餐厅') }}>
              {dining.slice(0, 6).map((v) => (
                <VenueCard key={v.key} v={v} now={now} />
              ))}
            </Rail>
          )}
          {play.length > 0 && (
            <Rail title={t('Play tonight', '今晚运动')} more={{ to: '/play', label: t('All courts', '全部场地') }}>
              {play.slice(0, 6).map((v) => (
                <VenueCard key={v.key} v={v} now={now} />
              ))}
            </Rail>
          )}
          {films.length > 0 && (
            <Rail title={t('Now showing', '正在上映')} more={{ to: '/movies', label: t('All movies', '全部电影') }} films>
              {films.slice(0, 6).map((f) => (
                <FilmCard key={f.film.id} f={f} now={now} />
              ))}
            </Rail>
          )}
        </>
      )}
      <p className="small muted" style={{ marginTop: '1.5rem' }}>
        {t('Run a restaurant, a court or a screen?', '经营餐厅、球场或影院？')} <a href={href('/list/dining')}>{t('List your venue', '入驻你的场地')}</a>
      </p>
    </section>
  );
}

function Rail({ title, more, films, children }: { title: string; more: { to: string; label: string }; films?: boolean; children: ReactNode }) {
  return (
    <div style={{ marginTop: '2rem' }}>
      <div className="section__head" style={{ marginBottom: '0.9rem' }}>
        <h3>{title}</h3>
        <a href={href(more.to)}>{more.label}</a>
      </div>
      <div className={`rail${films ? ' rail--films' : ''}`}>{children}</div>
    </div>
  );
}
