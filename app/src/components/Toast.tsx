import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';
import { explorerTx } from '@fairpass/shared';
import { useT } from '../i18n';

interface Toast {
  id: number;
  text: string;
  tx?: string;
  bad?: boolean;
  /** Set just before removal, so it can fade out (styles.css: 160ms). */
  leaving?: boolean;
}
const LEAVE_MS = 180;
const Ctx = createContext<(t: Omit<Toast, 'id'>) => void>(() => {});
let seq = 0;

export function ToastProvider({ children }: { children: ReactNode }) {
  const [list, setList] = useState<Toast[]>([]);
  const t = useT();
  const push = useCallback((x: Omit<Toast, 'id'>) => {
    const id = ++seq;
    setList((l) => [...l.slice(-2), { ...x, id }]);
    const ttl = x.bad ? 9000 : 6000;
    setTimeout(() => setList((l) => l.map((y) => (y.id === id ? { ...y, leaving: true } : y))), ttl - LEAVE_MS);
    setTimeout(() => setList((l) => l.filter((y) => y.id !== id)), ttl);
  }, []);
  return (
    <Ctx.Provider value={push}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {list.map((x) => (
          <div key={x.id} className={x.bad ? 'toast toast--stop' : 'toast'} data-leaving={x.leaving || undefined}>
            <span>{x.text}</span>
            {x.tx && (
              <a href={explorerTx(x.tx)} target="_blank" rel="noreferrer noopener">
                {t('Receipt', '凭证')}
              </a>
            )}
          </div>
        ))}
      </div>
    </Ctx.Provider>
  );
}

export const useToast = () => useContext(Ctx);
