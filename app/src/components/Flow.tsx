import { useCallback, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { explainError, explorerTx } from '@fairpass/shared';
import { IS_DEWEB } from '../env';
import { useT } from '../i18n';
import type { Mode } from '../lib/actions';
import { useGasless } from '../lib/wallet';
import { useToast } from './Toast';
import { IPen } from './Icons';

export type Phase = 'idle' | 'working' | 'done' | 'error';

/** Runs one user action: tracks progress, explains errors, refreshes chain data afterwards. */
export function useRun() {
  const [phase, setPhase] = useState<Phase>('idle');
  const [error, setError] = useState<string>();
  const [tx, setTx] = useState<string>();
  const qc = useQueryClient();
  const toast = useToast();
  const run = useCallback(
    async <R,>(fn: () => Promise<R>, done?: { toast?: string; tx?: (r: R) => string | undefined }) => {
      setPhase('working');
      setError(undefined);
      try {
        const r = await fn();
        const hash = done?.tx?.(r);
        setTx(hash);
        setPhase('done');
        if (done?.toast) toast({ text: done.toast, tx: hash });
        // Public RPC nodes can lag the relayer's node: refetch now and twice more shortly after.
        qc.invalidateQueries();
        setTimeout(() => qc.invalidateQueries(), 1500);
        setTimeout(() => qc.invalidateQueries(), 4000);
        return r;
      } catch (e) {
        setError(explainError(e));
        setPhase('error');
        return undefined;
      }
    },
    [qc, toast],
  );
  const reset = useCallback(() => {
    setPhase('idle');
    setError(undefined);
    setTx(undefined);
  }, []);
  return { phase, error, tx, run, reset, busy: phase === 'working' };
}

export function Working({ children }: { children?: ReactNode }) {
  const t = useT();
  return (
    <div className="flow__status" role="status" aria-live="polite">
      <span className="spinner" aria-hidden="true" />
      <span>{children ?? t('Confirm in your wallet, then give X Layer a few seconds…', '请在钱包中确认，然后稍等几秒…')}</span>
    </div>
  );
}

export function ErrorNote({ text }: { text?: string }) {
  if (!text) return null;
  return (
    <div className="note note--stop" role="alert">
      {text}
    </div>
  );
}

export function TxLink({ hash }: { hash?: string }) {
  const t = useT();
  if (!hash) return null;
  return (
    <a className="small" href={explorerTx(hash)} target="_blank" rel="noreferrer noopener">
      {t('See the receipt on the X Layer explorer', '在 X Layer 浏览器查看凭证')}
    </a>
  );
}

/** Gas-free by default; the wallet-pays path when the relayer is unavailable or on request. */
export function useMode(): [Mode, (m: Mode) => void, boolean] {
  const g = useGasless();
  const [pref, setPref] = useState<Mode>('gasless');
  const mode: Mode = g.available ? pref : 'direct';
  return [mode, setPref, g.available];
}

/**
 * Who pays the network fee. Gas-free is the default and needs no explanation up front; paying it
 * yourself lives behind one "Advanced" disclosure.
 */
export function ModeNote({ mode, setMode, available, gaslessWhat }: { mode: Mode; setMode: (m: Mode) => void; available: boolean; gaslessWhat?: string }) {
  const t = useT();
  if (IS_DEWEB)
    return <p className="xs muted">{t('On the onchain copy you pay a tiny bit of OKB gas.', '在链上版本中，你需要支付极少量 OKB 作为 gas。')}</p>;
  if (!available)
    return (
      <p className="xs muted">
        {t(
          'The gas-free service is offline right now, so your wallet pays a tiny bit of OKB gas.',
          '免 gas 服务暂时不可用，需要由你的钱包支付极少量 OKB gas。',
        )}
      </p>
    );
  return (
    <details className="advanced" open={mode === 'direct' || undefined}>
      <summary className="disclose">{t('Advanced: pay the gas myself', '高级：我自己付 gas')}</summary>
      <div>
        <p className="xs muted">
          {gaslessWhat ??
            t(
              'Normally you only confirm in your wallet and FairPass pays the network fee (gas).',
              '通常你只需在钱包里确认，网络手续费（gas）由 FairPass 支付。',
            )}
        </p>
        <label className="check">
          <input type="checkbox" checked={mode === 'direct'} onChange={(e) => setMode(e.target.checked ? 'direct' : 'gasless')} />
          <span>{t('Pay the gas from my own wallet (a tiny bit of OKB)', '用我自己的钱包付 gas（极少量 OKB）')}</span>
        </label>
      </div>
    </details>
  );
}

/** One line before every signature: what the wallet is about to ask, in plain words. */
export function Presign({ children }: { children: ReactNode }) {
  return (
    <p className="presign">
      <IPen />
      <span>{children}</span>
    </p>
  );
}

