import { useCallback, useEffect, useRef, useState } from 'react';
import { getVersion } from '@tauri-apps/api/app';
import { check, type Update } from '@tauri-apps/plugin-updater';
import { relaunch } from '@tauri-apps/plugin-process';

type Phase =
  | { kind: 'idle' }
  | { kind: 'checking' }
  | { kind: 'current' }
  | { kind: 'available'; version: string; notes?: string }
  | { kind: 'downloading'; percent: number | null }
  | { kind: 'installing' }
  | { kind: 'error'; message: string };

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export default function UpdateStatus() {
  const [version, setVersion] = useState('');
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' });
  const updateRef = useRef<Update | null>(null);
  const busyRef = useRef(false);

  const checkForUpdates = useCallback(async (manual: boolean) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setPhase({ kind: 'checking' });
    try {
      const update = await check({ timeout: 20000 });
      if (update) {
        updateRef.current = update;
        setPhase({ kind: 'available', version: update.version, notes: update.body });
      } else {
        setPhase({ kind: 'current' });
      }
    } catch (error) {
      setPhase(manual ? { kind: 'error', message: message(error) } : { kind: 'idle' });
    } finally {
      busyRef.current = false;
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    void getVersion()
      .then((value) => {
        if (!cancelled) setVersion(value);
      })
      .catch(() => undefined);

    if (!import.meta.env.PROD) {
      return () => {
        cancelled = true;
      };
    }

    const timer = window.setTimeout(() => void checkForUpdates(false), 1800);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [checkForUpdates]);

  const install = async () => {
    const update = updateRef.current;
    if (!update || busyRef.current) return;
    busyRef.current = true;
    let total = 0;
    let downloaded = 0;
    setPhase({ kind: 'downloading', percent: null });
    try {
      await update.downloadAndInstall(
        (event) => {
          if (event.event === 'Started') {
            total = event.data.contentLength ?? 0;
            setPhase({ kind: 'downloading', percent: total > 0 ? 0 : null });
          } else if (event.event === 'Progress') {
            downloaded += event.data.chunkLength;
            setPhase({
              kind: 'downloading',
              percent: total > 0 ? Math.min(100, Math.round((downloaded / total) * 100)) : null,
            });
          } else {
            setPhase({ kind: 'installing' });
          }
        },
        { restartAfterInstall: true },
      );
      setPhase({ kind: 'installing' });
      await relaunch();
    } catch (error) {
      setPhase({ kind: 'error', message: message(error) });
    } finally {
      busyRef.current = false;
    }
  };

  const versionLabel = version ? `v${version}` : 'Marknotes';

  if (phase.kind === 'available') {
    return (
      <button
        className="update-pill"
        onClick={() => void install()}
        title={phase.notes || `Install Marknotes ${phase.version}`}
      >
        Update to v{phase.version}
      </button>
    );
  }

  if (phase.kind === 'checking') {
    return <span className="update-muted">Checking for updates…</span>;
  }

  if (phase.kind === 'downloading') {
    return (
      <span className="update-muted">
        Downloading update{phase.percent === null ? '…' : ` ${phase.percent}%`}
      </span>
    );
  }

  if (phase.kind === 'installing') {
    return <span className="update-muted">Installing update…</span>;
  }

  if (phase.kind === 'current') {
    return (
      <button className="update-link" onClick={() => void checkForUpdates(true)}>
        Up to date · {versionLabel}
      </button>
    );
  }

  if (phase.kind === 'error') {
    return (
      <button
        className="update-link is-error"
        onClick={() => void checkForUpdates(true)}
        title={phase.message}
      >
        Update check failed
      </button>
    );
  }

  return (
    <button
      className="update-link"
      onClick={() => void checkForUpdates(true)}
      title="Check for updates"
    >
      {versionLabel}
    </button>
  );
}
