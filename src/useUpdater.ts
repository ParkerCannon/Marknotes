import { useCallback, useEffect, useRef, useState } from 'react';
import { getVersion } from '@tauri-apps/api/app';
import { check, type Update } from '@tauri-apps/plugin-updater';
import { relaunch } from '@tauri-apps/plugin-process';
import { flushOpenNotes } from './noteSaves';

export type UpdatePhase =
  | { kind: 'idle' }
  | { kind: 'checking' }
  | { kind: 'current' }
  | { kind: 'available'; version: string; notes?: string }
  | { kind: 'downloading'; percent: number | null }
  | { kind: 'installing' }
  | { kind: 'error'; message: string; source: 'check' | 'install' };

export interface UpdaterState {
  version: string;
  phase: UpdatePhase;
  checkNow: () => void;
  install: () => void;
  retry: () => void;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function useUpdater(): UpdaterState {
  const [version, setVersion] = useState('');
  const [phase, setPhase] = useState<UpdatePhase>({ kind: 'idle' });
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
        updateRef.current = null;
        setPhase({ kind: 'current' });
      }
    } catch (error) {
      setPhase(
        manual
          ? { kind: 'error', message: errorMessage(error), source: 'check' }
          : { kind: 'idle' },
      );
    } finally {
      busyRef.current = false;
    }
  }, []);

  const install = useCallback(async () => {
    const update = updateRef.current;
    if (!update || busyRef.current) return;
    busyRef.current = true;
    let total = 0;
    let downloaded = 0;
    setPhase({ kind: 'downloading', percent: null });
    try {
      await flushOpenNotes();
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
      setPhase({ kind: 'error', message: errorMessage(error), source: 'install' });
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

  const checkNow = useCallback(() => {
    void checkForUpdates(true);
  }, [checkForUpdates]);

  const installNow = useCallback(() => {
    void install();
  }, [install]);

  const retry = useCallback(() => {
    if (phase.kind !== 'error') return;
    if (phase.source === 'install' && updateRef.current) void install();
    else void checkForUpdates(true);
  }, [checkForUpdates, install, phase]);

  return { version, phase, checkNow, install: installNow, retry };
}
