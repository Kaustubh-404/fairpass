import { useEffect, useRef, useState } from 'react';
import { useT } from '../i18n';

/** Camera QR scanner. `qr-scanner` (and its worker) is loaded only when this mounts. */
export function Scanner({ onResult, paused = false, label }: { onResult: (text: string) => void; paused?: boolean; label: string }) {
  const t = useT();
  const video = useRef<HTMLVideoElement>(null);
  const cb = useRef(onResult);
  const pausedRef = useRef(paused);
  const last = useRef<{ text: string; at: number }>({ text: '', at: 0 });
  const [error, setError] = useState<string>();
  const [ready, setReady] = useState(false);
  cb.current = onResult;
  pausedRef.current = paused;

  useEffect(() => {
    let alive = true;
    let scanner: { stop(): void; destroy(): void } | undefined;
    import('qr-scanner')
      .then(async ({ default: QrScanner }) => {
        if (!alive || !video.current) return;
        if (!(await QrScanner.hasCamera())) {
          setError(t('No camera found on this device. Paste the code instead.', '此设备没有摄像头，请改为粘贴。'));
          return;
        }
        const s = new QrScanner(
          video.current,
          (r) => {
            if (pausedRef.current) return;
            const now = Date.now();
            if (r.data === last.current.text && now - last.current.at < 4000) return;
            last.current = { text: r.data, at: now };
            cb.current(r.data);
          },
          { returnDetailedScanResult: true, preferredCamera: 'environment', maxScansPerSecond: 6 },
        );
        scanner = s;
        await s.start();
        if (alive) setReady(true);
      })
      .catch(() => alive && setError(t('Camera access was blocked. Allow it in your browser settings, or paste the code.', '摄像头权限被拒绝。请在浏览器设置中允许，或改为粘贴。')));
    return () => {
      alive = false;
      scanner?.stop();
      scanner?.destroy();
    };
  }, [t]);

  return (
    <div className="scanner" aria-label={label}>
      <video ref={video} muted playsInline />
      <div className="scanner__frame" />
      {!ready && !error && (
        <div style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', color: '#fff' }}>
          <span className="spinner" />
        </div>
      )}
      {error && (
        <div style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', color: '#fff', padding: '1.5rem', textAlign: 'center' }}>
          <p>{error}</p>
        </div>
      )}
    </div>
  );
}
