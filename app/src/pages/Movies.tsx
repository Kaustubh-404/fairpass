import { useEffect, useState } from 'react';
import { describeSlot } from '@fairpass/shared';
import { useLang, useT } from '../i18n';
import { saleState, useNow, useRelayerUp } from '../lib/data';
import { href, useRoute } from '../lib/router';
import { dayLabel, dayStart, daysOf, filmsFrom, isBookable, slotLeft, timeLabel, upcomingSlots, useCatalog, venuesFrom } from '../lib/venues';
import { FilmCard, FilmPoster } from '../components/Venue';
import { SeatMap, useTakenSeats } from '../components/SeatMap';
import { BuyPanel, EnforcedBy, RuleGroups } from './EventPage';

/** Films now showing. The catalogue here is sample films for the demo; booking runs on the real chips. */
export function Movies() {
  const t = useT();
  const now = useNow();
  const catalog = useCatalog();
  const films = filmsFrom(catalog.data ?? []).filter((f) => upcomingSlots(f.shows, now).length > 0);
  const anySample = films.some((f) => f.film.sample);
  return (
    <div className="wrap">
      <div className="page-head">
        <h1>{t('Movies', '电影')}</h1>
        <p>
          {t(
            'Pick a show and your seats. Resale only at the price paid, a refund if the show is cancelled.',
            '选场次、选座位。只能按原价转售，场次取消就退款。',
          )}
        </p>
        {anySample && (
          <p className="note">
            {t(
              'These are sample films and a sample cinema for the demo. The tickets, seats and rules are real and run on X Layer.',
              '这些是演示用的示例电影和示例影院。门票、座位和规则都是真实的，运行在 X Layer 上。',
            )}
          </p>
        )}
      </div>
      {catalog.isLoading ? (
        <div className="filmgrid">
          <div className="skeleton" />
          <div className="skeleton" />
          <div className="skeleton" />
        </div>
      ) : films.length ? (
        <div className="filmgrid">
          {films.map((f) => (
            <FilmCard key={f.film.id} f={f} now={now} />
          ))}
        </div>
      ) : (
        <div className="empty">
          <p>{t('No shows on sale right now.', '目前没有在售的场次。')}</p>
          <a className="btn btn--primary" href={href('/list/movie')}>
            {t('List a screening', '发布放映场次')}
          </a>
        </div>
      )}
    </div>
  );
}

/** One film: pick a day, a cinema and a time, then seats. */
export function FilmPage({ filmId }: { filmId?: string }) {
  const t = useT();
  const { lang } = useLang();
  const now = useNow(15_000);
  const route = useRoute();
  const catalog = useCatalog();
  const relayerUp = useRelayerUp();
  const f = filmsFrom(catalog.data ?? []).find((x) => x.film.id === filmId);
  const shows = f ? upcomingSlots(f.shows, now) : [];
  const wanted = route.query.get('show');
  const [selected, setSelected] = useState<bigint | undefined>(wanted && /^\d+$/.test(wanted) ? BigInt(wanted) : undefined);
  const [day, setDay] = useState<number>();
  const [seats, setSeats] = useState<string[]>([]);
  const show = shows.find((s) => s.id === selected);
  const taken = useTakenSeats(show?.id, relayerUp.data === true);

  useEffect(() => {
    if (day !== undefined || !shows.length) return;
    const linked = shows.find((s) => s.id === selected);
    setDay(dayStart((linked ?? shows[0]).schedule.start));
  }, [shows, selected, day]);
  useEffect(() => setSeats([]), [selected]);
  useEffect(() => {
    if (f) document.title = `${f.film.title} · FairPass`;
  }, [f]);

  if (catalog.isLoading)
    return (
      <div className="wrap page-head">
        <div className="skeleton" style={{ minHeight: 280 }} />
      </div>
    );
  if (!f)
    return (
      <div className="wrap page-head">
        <h1>{t('Film not found', '找不到这部电影')}</h1>
        <p>
          <a className="btn" href={href('/movies')}>
            {t('All movies', '全部电影')}
          </a>
        </p>
      </div>
    );

  const days = daysOf(shows);
  const current = day ?? days[0];
  const todays = shows.filter((s) => dayStart(s.schedule.start) === current);
  const cinemas = venuesFrom(todays);
  const seatPicking = relayerUp.data === true;
  const left = show ? slotLeft(show) : 0;
  return (
    <div className="wrap">
      <header className="filmhead">
        <FilmPoster film={f.film} size="lg" />
        <div className="stack" style={{ ['--gap' as string]: '0.5rem' }}>
          <h1>{f.film.title}</h1>
          <p className="muted">
            {[f.film.cert, f.film.lang, f.film.genre, f.film.mins ? t(`${f.film.mins} min`, `${f.film.mins} 分钟`) : '', f.film.format]
              .filter(Boolean)
              .join(' · ')}
          </p>
          {f.film.sample && (
            <p className="note small">
              {t('A sample film for the demo: made-up title, real tickets and rules.', '演示用的示例电影：片名虚构，门票和规则是真实的。')}
            </p>
          )}
        </div>
      </header>

      <div className="evgrid">
        <div className="evgrid__main stack" style={{ ['--gap' as string]: '1.25rem' }}>
          <section className="panel stack" aria-labelledby="shows">
            <h2 id="shows">{t('Shows', '场次')}</h2>
            <div className="seg seg--scroll" role="group" aria-label={t('Day', '日期')}>
              {days.map((d) => (
                <button
                  key={d}
                  type="button"
                  aria-pressed={d === current}
                  onClick={() => {
                    setDay(d);
                    setSelected(undefined);
                  }}
                >
                  {dayLabel(d, now, lang)}
                </button>
              ))}
            </div>
            {cinemas.map((c) => (
              <div key={c.key} className="stack" style={{ ['--gap' as string]: '0.5rem' }}>
                <div>
                  <b>{c.place.name}</b>
                  <span className="xs muted"> · {[c.place.area, c.city].filter(Boolean).join(', ')}</span>
                </div>
                <div className="slots" role="group" aria-label={c.place.name}>
                  {c.slots.map((s) => {
                    const ok = isBookable(s, now) && slotLeft(s) > 0;
                    return (
                      <button key={s.id.toString()} type="button" className="slot" aria-pressed={selected === s.id} disabled={!ok} onClick={() => setSelected(s.id)}>
                        <span className="slot__time num">{timeLabel(s.schedule.start, lang)}</span>
                        <span className="slot__left">{ok ? t(`${slotLeft(s)} seats`, `剩 ${slotLeft(s)} 座`) : slotLeft(s) === 0 ? t('Full', '已满') : t('Closed', '已截止')}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </section>

          {show && seatPicking && (
            <section className="panel stack" aria-labelledby="seats">
              <h2 id="seats">{t('Your seats', '选座')}</h2>
              {taken.data ? (
                <SeatMap
                  capacity={show.rules.capacity}
                  taken={taken.data.taken}
                  picked={seats}
                  onChange={setSeats}
                  max={Math.min(10, left, show.rules.walletLimit || 10)}
                />
              ) : (
                <div className="skeleton" style={{ minHeight: 200 }} />
              )}
              <p className="xs muted">
                {t('The seat map is kept by the FairPass service for now; the tickets and their rules are on chain.', '座位表目前由 FairPass 服务保存；门票和规则都在链上。')}
              </p>
            </section>
          )}

          {show && (
            <section className="panel" aria-labelledby="show-rules">
              <h2 id="show-rules">{t('Locked rules for this show', '本场锁定规则')}</h2>
              <RuleGroups lines={describeSlot('movie', { ...show.rules, ...show.schedule }, show.symbol || 'USD', lang)} />
              <EnforcedBy />
            </section>
          )}
        </div>
        <aside className="evgrid__side" aria-label={t('Buy tickets', '购票')}>
          {show ? (
            <BuyPanel
              key={show.id.toString()}
              ev={show}
              st={saleState(show, now)}
              heading={seats.length ? t(`Seats ${seats.join(', ')}`, `座位 ${seats.join('、')}`) : t('Tickets', '购票')}
              seats={seatPicking ? seats : undefined}
            />
          ) : (
            <section className="panel stack">
              <h2>{t('Tickets', '购票')}</h2>
              <p className="small muted">{t('Pick a show to choose seats.', '选择场次后选座。')}</p>
            </section>
          )}
        </aside>
      </div>
    </div>
  );
}
