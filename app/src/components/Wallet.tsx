import { useId, useState } from 'react';
import { useAccount, useConnect, useConnectors, useDisconnect } from 'wagmi';
import { formatAmount } from '@fairpass/shared';
import type { Hex } from 'viem';
import { IS_LOCAL, IS_TESTNET, PAY_SYMBOL, TOKENS } from '../env';
import { useT } from '../i18n';
import { useOkbBalance, useTokenBalance } from '../lib/data';
import { currentDevKey, devAddressOf, devKeys, fundOnFork, switchDevKey } from '../lib/devWallet';
import { short } from '../lib/format';
import { href } from '../lib/router';
import { Sheet } from './Sheet';
import { FaucetButton } from './Faucet';
import { useToast } from './Toast';
import { useQueryClient } from '@tanstack/react-query';

const isMobile = () => typeof navigator !== 'undefined' && /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
const okxDeepLink = () => `okx://wallet/dapp/url?dappUrl=${encodeURIComponent(location.href)}`;

/** For people who have never used a wallet: the two things they need, and where help lives. */
export function FirstTime({ onNavigate, title }: { onNavigate?: () => void; title?: string }) {
  const t = useT();
  const id = useId();
  return (
    <section className="firsttime" aria-labelledby={id}>
      <h3 id={id}>{title ?? t('First time? You need 2 things', '第一次用？你需要两样东西')}</h3>
      <ol>
        <li>
          <b>{t('A wallet app, like OKX Wallet', '一个钱包应用，比如 OKX Wallet')}</b>
          <span className="muted">{t('Free. Your tickets live in it. Any wallet that works on X Layer is fine.', '免费，你的门票就存在里面。任何支持 X Layer 的钱包都可以。')}</span>
          {isMobile() ? (
            <a href={okxDeepLink()}>{t('Open this page in OKX Wallet', '在 OKX Wallet 中打开本页')}</a>
          ) : (
            <a href="https://www.okx.com/web3" target="_blank" rel="noreferrer noopener">
              {t('Get OKX Wallet', '下载 OKX Wallet')}
            </a>
          )}
        </li>
        <li>
          {IS_TESTNET ? (
            <>
              <b>{t(`Test dollars (${PAY_SYMBOL})`, `测试美元（${PAY_SYMBOL}）`)}</b>
              <span className="muted">
                {t('Free and worth nothing: after you connect, tap Get test dollars in the wallet menu.', '免费且没有价值：连接后，在钱包菜单里点“领取测试美元”。')}
              </span>
            </>
          ) : (
            <>
              <b>{t(`US dollars (${PAY_SYMBOL}) on X Layer`, `X Layer 上的美元（${PAY_SYMBOL}）`)}</b>
              <span className="muted">
                {t(
                  `${PAY_SYMBOL} is a digital US dollar: 1 ${PAY_SYMBOL} = 1 dollar. You need enough for the ticket. No OKB needed: FairPass pays the network fee.`,
                  `${PAY_SYMBOL} 是数字美元：1 ${PAY_SYMBOL} = 1 美元。够买票就行，不需要 OKB：网络手续费由 FairPass 支付。`,
                )}
              </span>
              {IS_LOCAL && <span className="muted">{t('On this local fork: fund the dev wallet from the wallet menu.', '本地分叉链：可在钱包菜单中给开发钱包充值。')}</span>}
            </>
          )}
        </li>
      </ol>
      <a href={href('/help')} onClick={onNavigate}>
        {t('How FairPass works', 'FairPass 怎么用')}
      </a>
    </section>
  );
}

export function WalletButton() {
  const t = useT();
  const { address, isConnected } = useAccount();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button className={isConnected ? 'iconbtn' : 'btn btn--ink btn--sm'} onClick={() => setOpen(true)} aria-haspopup="dialog">
        {isConnected && address ? short(address) : t('Connect', '连接钱包')}
      </button>
      <Sheet open={open} onClose={() => setOpen(false)} title={isConnected ? t('Your wallet', '你的钱包') : t('Connect a wallet', '连接钱包')}>
        {isConnected ? <Account onDone={() => setOpen(false)} /> : <Connect onDone={() => setOpen(false)} />}
      </Sheet>
    </>
  );
}

export function useConnectSheet() {
  const [open, setOpen] = useState(false);
  const t = useT();
  const sheet = (
    <Sheet open={open} onClose={() => setOpen(false)} title={t('Connect a wallet', '连接钱包')}>
      <Connect onDone={() => setOpen(false)} />
    </Sheet>
  );
  return { open: () => setOpen(true), sheet };
}

function Connect({ onDone }: { onDone: () => void }) {
  const t = useT();
  const connectors = useConnectors();
  const { connectAsync, isPending, error } = useConnect();
  const discovered = connectors.filter((c) => c.type === 'injected' && c.id !== 'injected');
  const hasInjected = typeof window !== 'undefined' && 'ethereum' in window;
  const list = [
    ...discovered.sort((a, b) => (/okex|okx/i.test(String(b.rdns ?? b.id)) ? 1 : 0) - (/okex|okx/i.test(String(a.rdns ?? a.id)) ? 1 : 0)),
    ...(discovered.length === 0 && hasInjected ? connectors.filter((c) => c.id === 'injected') : []),
  ];
  const dev = connectors.find((c) => c.id === 'devWallet');
  return (
    <div className="stack">
      <p className="small muted">
        {t(
          'FairPass works with any wallet on X Layer. OKX Wallet is the smoothest: buying is gas-free, you only confirm.',
          'FairPass 支持 X Layer 上的任何钱包。推荐 OKX Wallet：购票免 gas，只需确认。',
        )}
      </p>
      {list.map((c) => (
        <button
          key={c.uid}
          className="btn btn--block"
          disabled={isPending}
          onClick={async () => {
            await connectAsync({ connector: c }).then(onDone, () => {});
          }}
        >
          {c.icon && <img src={c.icon} alt="" width={24} height={24} />}
          {c.id === 'injected' ? t('Browser wallet', '浏览器钱包') : c.name}
        </button>
      ))}
      {list.length === 0 && (
        <>
          {isMobile() ? (
            <a className="btn btn--primary btn--block" href={okxDeepLink()}>
              {t('Open in OKX Wallet', '在 OKX Wallet 中打开')}
            </a>
          ) : (
            <p className="note">{t('No wallet found in this browser.', '此浏览器中没有找到钱包。')}</p>
          )}
          <FirstTime onNavigate={onDone} />
        </>
      )}
      {list.length > 0 && isMobile() && (
        <a className="btn btn--quiet" href={okxDeepLink()}>
          {t('Open in OKX Wallet', '在 OKX Wallet 中打开')}
        </a>
      )}
      {list.length > 0 && (
        <details>
          <summary className="disclose">{t('First time? You need 2 things', '第一次用？你需要两样东西')}</summary>
          <FirstTime onNavigate={onDone} title={t('What you need', '你需要')} />
        </details>
      )}
      {IS_LOCAL && dev && (
        <div className="panel stack" style={{ ['--gap' as string]: '0.6rem' }}>
          <b>{t('Dev wallet (local fork only)', '开发钱包（仅限本地分叉链）')}</b>
          <p className="xs muted">
            {t('A throwaway key kept in this browser, for testing without an extension.', '保存在本浏览器中的临时私钥，用于无插件测试。')}{' '}
            <span className="mono-addr">{devAddressOf(currentDevKey())}</span>
          </p>
          <button className="btn btn--ink btn--block" onClick={() => connectAsync({ connector: dev }).then(onDone, () => {})}>
            {t('Use dev wallet', '使用开发钱包')}
          </button>
        </div>
      )}
      {error && <p className="note note--stop">{error.message.split('\n')[0]}</p>}
    </div>
  );
}

function Account({ onDone }: { onDone: () => void }) {
  const t = useT();
  const { address, connector } = useAccount();
  const { disconnect } = useDisconnect();
  const okb = useOkbBalance(address);
  const toast = useToast();
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const isDev = connector?.id === 'devWallet';
  return (
    <div className="stack">
      <p className="mono-addr small">{address}</p>
      <dl className="kv">
        <dt>OKB</dt>
        <dd>{okb.data !== undefined ? (Number(okb.data) / 1e18).toFixed(4) : '…'}</dd>
        {TOKENS.map((tk) => (
          <TokenRow key={tk.address} token={tk.address} symbol={tk.symbol} owner={address} />
        ))}
      </dl>
      <FaucetButton address={address} />
      <div className="row">
        <a className="btn btn--sm" href={href('/me')} onClick={onDone}>
          {t('My tickets', '我的票')}
        </a>
        <a className="btn btn--sm" href={href('/org')} onClick={onDone}>
          {t('My events', '我的活动')}
        </a>
        <button
          className="btn btn--sm"
          onClick={() => {
            disconnect();
            onDone();
          }}
        >
          {t('Disconnect', '断开连接')}
        </button>
      </div>
      {isDev && address && (
        <div className="panel stack" style={{ ['--gap' as string]: '0.6rem' }}>
          <b>{t('Dev wallet', '开发钱包')}</b>
          <button
            className="btn btn--primary btn--sm"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                const what = await fundOnFork(address);
                toast({ text: t(`Added ${what} on the local fork.`, `已在本地分叉链上添加 ${what}。`) });
                qc.invalidateQueries();
              } catch (e) {
                toast({ text: String((e as Error).message), bad: true });
              } finally {
                setBusy(false);
              }
            }}
          >
            {t('Fund on the fork (OKB + test money)', '在分叉链上充值（OKB + 测试资金）')}
          </button>
          <label className="field">
            <span className="label">{t('Switch account', '切换账户')}</span>
            <select
              className="select"
              value={currentDevKey()}
              onChange={(e) => {
                switchDevKey(e.target.value as Hex);
                qc.invalidateQueries();
              }}
            >
              {devKeys().map((k) => (
                <option key={k} value={k}>
                  {short(devAddressOf(k))}
                </option>
              ))}
            </select>
          </label>
          <button
            className="btn btn--sm"
            onClick={() => {
              switchDevKey();
              qc.invalidateQueries();
            }}
          >
            {t('New dev account', '新建开发账户')}
          </button>
        </div>
      )}
    </div>
  );
}

function TokenRow({ token, symbol, owner }: { token: `0x${string}`; symbol: string; owner?: `0x${string}` }) {
  const b = useTokenBalance(token, owner);
  return (
    <>
      <dt>{symbol}</dt>
      <dd>{b.data !== undefined ? formatAmount(b.data) : '…'}</dd>
    </>
  );
}
