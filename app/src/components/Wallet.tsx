import { useState } from 'react';
import { useAccount, useConnect, useConnectors, useDisconnect } from 'wagmi';
import { formatAmount } from '@fairpass/shared';
import type { Hex } from 'viem';
import { IS_LOCAL, TOKENS } from '../env';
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
        <div className="stack" style={{ ['--gap' as string]: '0.6rem' }}>
          {isMobile() ? (
            <a className="btn btn--primary btn--block" href={okxDeepLink()}>
              {t('Open in OKX Wallet', '在 OKX Wallet 中打开')}
            </a>
          ) : (
            <p className="note">{t('No wallet found in this browser.', '此浏览器中没有找到钱包。')}</p>
          )}
          <a className="btn btn--block" href="https://www.okx.com/web3" target="_blank" rel="noreferrer noopener">
            {t('Get OKX Wallet', '下载 OKX Wallet')}
          </a>
        </div>
      )}
      {list.length > 0 && isMobile() && (
        <a className="btn btn--quiet" href={okxDeepLink()}>
          {t('Open in OKX Wallet', '在 OKX Wallet 中打开')}
        </a>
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
