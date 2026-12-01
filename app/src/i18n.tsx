import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { Lang } from '@fairpass/shared';

const KEY = 'fairpass:lang';

function initialLang(): Lang {
  try {
    const s = localStorage.getItem(KEY);
    if (s === 'en' || s === 'zh') return s;
  } catch {
    /* ignore */
  }
  return typeof navigator !== 'undefined' && /^zh/i.test(navigator.language) ? 'zh' : 'en';
}

interface Ctx {
  lang: Lang;
  setLang: (l: Lang) => void;
}
const LangCtx = createContext<Ctx>({ lang: 'en', setLang: () => {} });

export function LangProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(initialLang);
  const setLang = useCallback((l: Lang) => {
    setLangState(l);
    try {
      localStorage.setItem(KEY, l);
    } catch {
      /* ignore */
    }
  }, []);
  useEffect(() => {
    document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en';
  }, [lang]);
  const v = useMemo(() => ({ lang, setLang }), [lang, setLang]);
  return <LangCtx.Provider value={v}>{children}</LangCtx.Provider>;
}

export const useLang = () => useContext(LangCtx);

/** The dictionary lives next to its use: t('English', '中文'). */
export function useT() {
  const { lang } = useLang();
  return useCallback((en: string, zh: string) => (lang === 'zh' ? zh : en), [lang]);
}
export type T = ReturnType<typeof useT>;
