import { getCurrentWindow } from '@tauri-apps/api/window';

type Flush = () => Promise<void>;

const openNotes = new Set<Flush>();
const inFlight = new Map<string, Promise<void>>();

export function noteKey(vaultPath: string, path: string): string {
  return `${vaultPath}\n${path}`;
}

export function registerOpenNote(flush: Flush): () => void {
  openNotes.add(flush);
  return () => {
    openNotes.delete(flush);
  };
}

export function trackSave(key: string, save: Promise<void>) {
  inFlight.set(key, save);
  const clear = () => {
    if (inFlight.get(key) === save) inFlight.delete(key);
  };
  save.then(clear, clear);
}

/** Resolves once any save already running for this note has finished. */
export async function waitForSave(key: string): Promise<void> {
  await inFlight.get(key)?.catch(() => undefined);
}

/** Saves every pending edit. Rejects if any of them could not be saved. */
export async function flushOpenNotes(): Promise<void> {
  const results = await Promise.allSettled([...[...openNotes].map((flush) => flush()), ...inFlight.values()]);
  const failed = results.find((result) => result.status === 'rejected');
  if (failed) throw failed.reason;
}

/** Finishes pending saves before this window closes. */
export function saveBeforeClose() {
  void getCurrentWindow()
    .onCloseRequested(async (event) => {
      try {
        await flushOpenNotes();
      } catch {
        if (!window.confirm('Some edits could not be saved. Close anyway and lose them?')) {
          event.preventDefault();
        }
      }
    })
    .catch((error: unknown) => console.error('Could not watch for window close', error));
}
