import { useEffect, useState } from 'react';

export interface Route {
  path: string;
  parts: string[];
  query: URLSearchParams;
}

function parse(): Route {
  const raw = location.hash.replace(/^#/, '') || '/';
  const [p, q = ''] = raw.split('?');
  const path = p.startsWith('/') ? p : `/${p}`;
  return { path, parts: path.split('/').filter(Boolean), query: new URLSearchParams(q) };
}

export function useRoute(): Route {
  const [r, setR] = useState(parse);
  useEffect(() => {
    const on = () => setR(parse());
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return r;
}

export const href = (to: string) => `#${to.startsWith('/') ? to : `/${to}`}`;

export function navigate(to: string) {
  location.hash = href(to);
}

/** Parses a positive integer route param as bigint, else undefined. */
export function idParam(s: string | undefined): bigint | undefined {
  return s && /^\d{1,20}$/.test(s) && s !== '0' ? BigInt(s) : undefined;
}
