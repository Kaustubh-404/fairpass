import { useEffect, useState } from 'react';
import { Spinner } from './Spinner';

/** QR code as crisp SVG. The encoder is loaded on demand (kept out of the main bundle). */
export function QR({ value, label }: { value: string; label: string }) {
  const [path, setPath] = useState<{ d: string; n: number } | null>(null);
  useEffect(() => {
    let alive = true;
    import('uqr').then(({ encode }) => {
      if (!alive) return;
      const { data, size } = encode(value, { ecc: 'M', border: 2 });
      let d = '';
      for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (data[y][x]) d += `M${x} ${y}h1v1h-1z`;
      setPath({ d, n: size });
    });
    return () => {
      alive = false;
    };
  }, [value]);
  return (
    <div className="qr" role="img" aria-label={label}>
      {path ? (
        <svg viewBox={`0 0 ${path.n} ${path.n}`} shapeRendering="crispEdges">
          <rect className="qr__bg" width={path.n} height={path.n} />
          <path className="qr__fg" d={path.d} />
        </svg>
      ) : (
        <div style={{ aspectRatio: '1', display: 'grid', placeItems: 'center' }}>
          <Spinner />
        </div>
      )}
    </div>
  );
}
