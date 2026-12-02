import type { ReactNode } from 'react';
import { useSwitchChain } from 'wagmi';
import { explorerAddress } from '@fairpass/shared';
import { chain, deployment, IS_DEWEB, IS_LOCAL, IS_TESTNET, STAND_IN } from '../env';
import { useLang, useT } from '../i18n';
import { href } from '../lib/router';
import { useTheme } from '../lib/theme';
import { useWallet } from '../lib/wallet';
import { IDining, IEvents, IFilm, IMoon, IPlay, IStage, ISun, ITicket, Mark } from './Icons';
import { WalletButton } from './Wallet';

export function Layout({ path, children }: { path: string; children: ReactNode }) {
  const t = useT();
  const { lang, setLang } = useLang();
  const theme = useTheme();
  const { wrongChain } = useWallet();
  const { switchChain, isPending } = useSwitchChain();
  const events = { to: '/events', label: t('Events', '活动'), icon: IEvents, match: ['/events', '/e/', '/market'] };
  const dining = { to: '/dining', label: t('Dining', '订餐'), icon: IDining, match: ['/dining', '/pay/', '/split/'] };
  const play = { to: '/play', label: t('Play', '运动'), icon: IPlay, match: ['/play'] };
  const movies = { to: '/movies', label: t('Movies', '电影'), icon: IFilm, match: ['/movies'] };
  const me = { to: '/me', label: t('My tickets', '我的票'), icon: ITicket, match: ['/me'] };
  const org = { to: '/org', label: t('Organize', '办活动'), icon: IStage, match: ['/org', '/create', '/scan', '/list'] };
  const nav = [events, dining, play, movies, { ...me, label: t('Tickets', '我的票') }, org];
  // Phones: five tabs; Organize lives in the header, footer and home page there.
  const tabs = [events, dining, play, movies, { ...me, label: t('Tickets', '票') }];
  const current = (m: string[]) => m.some((p) => path === p || path.startsWith(p.endsWith('/') ? p : `${p}/`));
  const skip = (
    <a className="skip" href="#main" onClick={(e) => (e.preventDefault(), document.getElementById('main')?.focus())}>
      {t('Skip to content', '跳到正文')}
    </a>
  );
  const envBanner = (
    <>
      {(STAND_IN || IS_TESTNET) && (
        <div className="banner banner--test">
          {t('Testnet · test dollars with no real value', '测试网 · 测试美元没有真实价值')}
          {IS_LOCAL && t(' · local fork', ' · 本地分叉')} · <a href={href('/help')}>{t('How this works', '这是怎么回事')}</a>
        </div>
      )}
      {IS_LOCAL && !(STAND_IN || IS_TESTNET) && (
        <div className="banner banner--warn">
          {t('Local test fork: nothing here is real money.', '本地测试分叉链：这里没有真实资金。')}
        </div>
      )}
    </>
  );
  const chainBanner = (
    <>
      {wrongChain && (
        <div className="banner banner--warn" role="alert">
          {t('Your wallet is on another network.', '你的钱包连接的是其他网络。')}
          <button className="btn btn--ink btn--sm" disabled={isPending} onClick={() => switchChain({ chainId: chain.id })}>
            {t('Switch to X Layer', '切换到 X Layer')}
          </button>
        </div>
      )}
    </>
  );
  // The door scanner is a tool held at the door: no site header, footer or tab bar to tap by mistake.
  // The page draws its own top bar with a clear Exit.
  if (path.startsWith('/scan/'))
    return (
      <div className="scanmode">
        {skip}
        {envBanner}
        {chainBanner}
        <main id="main" tabIndex={-1}>
          {children}
        </main>
      </div>
    );
  return (
    <>
      {skip}
      {envBanner}
      <header className="header">
        <div className="wrap header__inner">
          <a className="brand" href={href('/')} aria-label="FairPass, home">
            <Mark className="brand__mark" />
            FairPass
          </a>
          <nav className="nav" aria-label={t('Main', '主导航')}>
            {nav.map((n) => (
              <a key={n.to} href={href(n.to)} aria-current={current(n.match) ? 'page' : undefined}>
                {n.label}
              </a>
            ))}
          </nav>
          <div className="header__tools">
            <button
              className="iconbtn"
              onClick={() => setLang(lang === 'en' ? 'zh' : 'en')}
              aria-label={lang === 'en' ? '切换到中文' : 'Switch to English'}
              lang={lang === 'en' ? 'zh' : 'en'}
            >
              {lang === 'en' ? '中' : 'EN'}
            </button>
            <button
              className="iconbtn"
              onClick={theme.toggle}
              aria-label={theme.dark ? t('Use light theme', '切换到浅色') : t('Use dark theme', '切换到深色')}
            >
              {theme.dark ? <ISun width={18} height={18} /> : <IMoon width={18} height={18} />}
            </button>
            <WalletButton />
          </div>
        </div>
      </header>
      {chainBanner}
      <main id="main" tabIndex={-1}>
        {children}
      </main>
      <footer className="footer">
        <div className="wrap footer__grid">
          <span>
            <b>FairPass</b> {t('runs on X Layer. No owner, no upgrades, no admin keys.', '运行在 X Layer 上。没有所有者、不可升级、没有管理员密钥。')}
          </span>
          <a href={href('/help')}>{t('How FairPass works', 'FairPass 怎么用')}</a>
          <a href={href('/verify')}>{t('Verify the chips', '验证规则芯片')}</a>
          <a href={href('/stats')}>{t('Public numbers', '公开数据')}</a>
          <a href={href('/create')}>{t('Create an event', '创建活动')}</a>
          <a href={href('/list/dining')}>{t('List your venue', '入驻场地')}</a>
          <a href={href('/market')}>{t('Resale market', '转售市场')}</a>
          <a href={explorerAddress(deployment.fairpass)} target="_blank" rel="noreferrer noopener">
            {t('Contract', '合约')}
          </a>
          {IS_DEWEB && <span>{t('You are on the onchain copy (DeWEB).', '你正在使用链上版本（DeWEB）。')}</span>}
        </div>
      </footer>
      <nav className="tabbar" aria-label={t('Main', '主导航')}>
        {tabs.map((n) => (
          <a key={n.to} href={href(n.to)} aria-current={current(n.match) ? 'page' : undefined}>
            <n.icon />
            {n.label}
          </a>
        ))}
      </nav>
    </>
  );
}
