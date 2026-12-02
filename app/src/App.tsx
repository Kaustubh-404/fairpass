import { lazy, Suspense, useEffect, useRef } from 'react';
import { deploymentError, DEPLOYMENT_NAME } from './env';
import { Layout } from './components/Layout';
import { useRoute } from './lib/router';
import { useT } from './i18n';
import { Landing } from './pages/Landing';
import { Events } from './pages/Events';
import { EventPage } from './pages/EventPage';

const MyTickets = lazy(() => import('./pages/MyTickets'));
const TicketPage = lazy(() => import('./pages/TicketPage'));
const Market = lazy(() => import('./pages/Market'));
const Create = lazy(() => import('./pages/Create'));
const Org = lazy(() => import('./pages/Org'));
const OrgEvent = lazy(() => import('./pages/OrgEvent'));
const Scan = lazy(() => import('./pages/Scan'));
const Verify = lazy(() => import('./pages/Verify'));
const Stats = lazy(() => import('./pages/Stats'));
const Help = lazy(() => import('./pages/Help'));
const Venues = lazy(() => import('./pages/Venues'));
const VenuePage = lazy(() => import('./pages/VenuePage'));
const Movies = lazy(() => import('./pages/Movies').then((m) => ({ default: m.Movies })));
const FilmPage = lazy(() => import('./pages/Movies').then((m) => ({ default: m.FilmPage })));
const Pay = lazy(() => import('./pages/Pay'));
const Split = lazy(() => import('./pages/Pay').then((m) => ({ default: m.Split })));
const CreateVenue = lazy(() => import('./pages/CreateVenue'));

export function App() {
  const route = useRoute();
  const t = useT();
  const [a, b, c, d] = route.parts;

  const first = useRef(true);
  // A new page: back to the top, and focus moves to it for keyboard and screen-reader users (not on
  // first load). Only the route drives this; switching language must not move focus.
  useEffect(() => {
    window.scrollTo(0, 0);
    if (first.current) first.current = false;
    else document.getElementById('main')?.focus({ preventScroll: true });
  }, [route.path]);

  useEffect(() => {
    const titles: Record<string, [string, string]> = {
      events: ['Events', '活动'],
      me: ['My tickets', '我的票'],
      market: ['Resale', '转售'],
      create: ['Create an event', '创建活动'],
      org: ['Organize', '办活动'],
      scan: ['Door scanner', '检票'],
      verify: ['Verify the chips', '验证芯片'],
      stats: ['Public numbers', '公开数据'],
      help: ['How FairPass works', 'FairPass 怎么用'],
      dining: ['Dining', '订餐厅'],
      play: ['Play', '订场地'],
      movies: ['Movies', '电影'],
      list: ['List your venue', '入驻场地'],
      pay: ['Pay the bill', '买单'],
      split: ['Split the bill', 'AA 买单'],
    };
    const tt = a ? titles[a] : undefined;
    if (a !== 'e' && a !== 'v' && !(a === 'movies' && b)) document.title = tt ? `${t(tt[0], tt[1])} · FairPass` : t('FairPass: tickets with locked rules', 'FairPass：规则锁定的门票');
  }, [route.path, a, t]);

  if (deploymentError) {
    return (
      <div className="wrap page-head">
        <h1>FairPass</h1>
        <p>
          {t('This build has no FairPass deployment named', '此版本没有名为')} “{DEPLOYMENT_NAME}”
          {t('. Set VITE_DEPLOYMENT and rebuild.', ' 的部署。请设置 VITE_DEPLOYMENT 后重新构建。')}
        </p>
      </div>
    );
  }

  let page;
  if (!a) page = <Landing />;
  else if (a === 'events') page = <Events />;
  else if (a === 'e') page = <EventPage id={b} />;
  else if (a === 'me' && b) page = <TicketPage id={b} />;
  else if (a === 'me') page = <MyTickets />;
  else if (a === 'market') page = <Market />;
  else if (a === 'create') page = <Create />;
  else if (a === 'org' && b) page = <OrgEvent id={b} />;
  else if (a === 'org') page = <Org />;
  else if (a === 'scan') page = <Scan id={b} />;
  else if (a === 'verify') page = <Verify />;
  else if (a === 'stats') page = <Stats />;
  else if (a === 'help') page = <Help />;
  else if (a === 'dining') page = <Venues kind="dining" />;
  else if (a === 'play') page = <Venues kind="play" />;
  else if (a === 'v') page = <VenuePage organizer={b} placeId={c} />;
  else if (a === 'movies' && b) page = <FilmPage filmId={b} />;
  else if (a === 'movies') page = <Movies />;
  else if (a === 'pay') page = <Pay organizer={b} placeId={c} />;
  else if (a === 'split') page = <Split organizer={b} placeId={c} refId={d} />;
  else if (a === 'list') page = <CreateVenue kind={b} />;
  else page = <NotFound />;

  return (
    <Layout path={route.path}>
      <Suspense
        fallback={
          <div className="wrap page-head">
            <div className="skeleton" />
          </div>
        }
      >
        {page}
      </Suspense>
    </Layout>
  );
}

function NotFound() {
  const t = useT();
  return (
    <div className="wrap page-head">
      <h1>{t('Nothing here', '这里什么都没有')}</h1>
      <p>{t('That page does not exist. Try the events list.', '页面不存在。去看看活动列表吧。')}</p>
      <p>
        <a className="btn btn--primary" href="#/events">
          {t('Browse events', '浏览活动')}
        </a>
      </p>
    </div>
  );
}
