import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { Address } from 'viem';
import { deployment, GASLESS_POSSIBLE } from '../env';
import { useT } from '../i18n';
import { relayer } from '../lib/client';
import { useToast } from './Toast';

/** Testnet only: 1,000 test dollars (and a little test OKB if needed) from the relayer faucet. */
export function FaucetButton({ address, block = false }: { address?: Address; block?: boolean }) {
  const t = useT();
  const toast = useToast();
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string>();
  if (!deployment?.testToken || !address || !GASLESS_POSSIBLE) return null;
  const symbol = deployment.testTokenSymbol ?? 'tUSD';
  return (
    <div className="stack" style={{ ['--gap' as string]: '0.4rem' }}>
      <button
        type="button"
        className={`btn btn--sm${block ? ' btn--block' : ''}`}
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setMsg(undefined);
          try {
            const r = await relayer.faucet(address);
            if (r.ok) {
              toast({ text: t(`1,000 ${symbol} are on the way.`, `1,000 ${symbol} 正在发送。`), tx: r.txHash });
              setTimeout(() => qc.invalidateQueries(), 2500);
            } else if (/cool|24|wait|already|too soon|recent/i.test(r.error ?? '')) {
              setMsg(t('You already got test dollars today. You can ask again 24 hours after the last time.', '你今天已经领过测试美元了。距上次领取 24 小时后可再次领取。'));
            } else {
              setMsg(r.error ?? t('The faucet could not send right now.', '水龙头暂时无法发送。'));
            }
          } catch {
            setMsg(t('The faucet is unreachable right now. Try again in a minute.', '水龙头暂时无法访问，请稍后再试。'));
          } finally {
            setBusy(false);
          }
        }}
      >
        {busy ? t('Sending…', '发送中…') : t('Get test dollars', '领取测试美元')}
      </button>
      {msg && <p className="xs muted">{msg}</p>}
    </div>
  );
}
