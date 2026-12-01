import { useState } from 'react';
import { useT } from '../i18n';
import { CATEGORIES, useEvents, useNow, type Category } from '../lib/data';
import { href } from '../lib/router';
import { EventTicket } from '../components/EventTicket';

export function Events() {
  const t = useT();
  const now = useNow();
  const events = useEvents(200);
  const [q, setQ] = useState('');
  const [cat, setCat] = useState<Category | 'all'>('all');
  const [when, setWhen] = useState<'upcoming' | 'past'>('upcoming');
  const catLabel: Record<Category, string> = {
    meetup: t('Meetups', '聚会'),
    concert: t('Concerts', '演出'),
    workshop: t('Workshops', '工作坊'),
    sports: t('Sports', '运动'),
    other: t('Other', '其他'),
  };
  const needle = q.trim().toLowerCase();
  const list = (events.data ?? [])
    .filter((e) => (when === 'upcoming' ? e.schedule.end >= now : e.schedule.end < now))
    .filter((e) => cat === 'all' || (e.meta.category ?? 'other') === cat)
    .filter((e) => !needle || [e.title, e.meta.venue, e.meta.city, e.meta.description].join(' ').toLowerCase().includes(needle))
    .sort((a, b) => (when === 'upcoming' ? a.schedule.start - b.schedule.start : b.schedule.start - a.schedule.start));

  return (
    <div className="wrap">
      <div className="page-head">
        <h1>{t('Events', '活动')}</h1>
        <p>{t('Every ticket here follows rules locked on X Layer: capped resale, real refunds.', '这里的每张票都遵守锁定在 X Layer 上的规则：转售有上限，退款有保障。')}</p>
      </div>
      <div className="stack" style={{ ['--gap' as string]: '0.75rem', marginBottom: '1.5rem' }}>
        <div className="field">
          <label htmlFor="q" className="sr-only">
            {t('Search events', '搜索活动')}
          </label>
          <input
            id="q"
            className="input"
            type="search"
            placeholder={t('Search by name, venue or city', '按名称、场地或城市搜索')}
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>
        <div className="spread">
          <div className="seg" role="group" aria-label={t('Category', '类别')}>
            <button aria-pressed={cat === 'all'} onClick={() => setCat('all')}>
              {t('All', '全部')}
            </button>
            {CATEGORIES.map((c) => (
              <button key={c} aria-pressed={cat === c} onClick={() => setCat(c)}>
                {catLabel[c]}
              </button>
            ))}
          </div>
          <div className="seg" role="group" aria-label={t('When', '时间')}>
            <button aria-pressed={when === 'upcoming'} onClick={() => setWhen('upcoming')}>
              {t('Upcoming', '即将开始')}
            </button>
            <button aria-pressed={when === 'past'} onClick={() => setWhen('past')}>
              {t('Past', '已结束')}
            </button>
          </div>
        </div>
      </div>
      {events.isLoading ? (
        <div className="grid grid--3">
          <div className="skeleton" />
          <div className="skeleton" />
          <div className="skeleton" />
        </div>
      ) : events.isError ? (
        <div className="empty">
          <p>{t('Could not reach X Layer. Check your connection and try again.', '无法连接 X Layer。请检查网络后重试。')}</p>
          <button className="btn" onClick={() => events.refetch()}>
            {t('Try again', '重试')}
          </button>
        </div>
      ) : list.length ? (
        <div className="grid grid--3">
          {list.map((e) => (
            <EventTicket key={e.id.toString()} ev={e} now={now} />
          ))}
        </div>
      ) : (
        <div className="empty">
          <p>
            {needle || cat !== 'all'
              ? t('No events match. Try another search or category.', '没有匹配的活动。换个关键词或类别试试。')
              : when === 'upcoming'
                ? t('No upcoming events yet.', '还没有即将开始的活动。')
                : t('No past events yet.', '还没有已结束的活动。')}
          </p>
          <a className="btn btn--primary" href={href('/create')}>
            {t('Create an event', '创建活动')}
          </a>
        </div>
      )}
    </div>
  );
}
