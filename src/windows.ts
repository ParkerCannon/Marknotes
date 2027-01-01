import { WebviewWindow } from '@tauri-apps/api/webviewWindow';

/** Opens a standalone Marknotes window showing a single note from the vault. */
export function openNoteWindow(vaultPath: string, notePath: string): boolean {
  const title = notePath.split('/').pop()?.replace(/\.md$/i, '') ?? 'Note';
  const label = `note-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const params = new URLSearchParams({ noteWindow: '1', vault: vaultPath, note: notePath });
  try {
    const win = new WebviewWindow(label, {
      url: `index.html?${params.toString()}`,
      title: `${title} — Marknotes`,
      width: 840,
      height: 680,
      minWidth: 360,
      minHeight: 420,
      center: true,
    });
    win.once('tauri://error', (error) => {
      console.error('Could not open note window', error);
    });
    return true;
  } catch (error) {
    console.error('Could not open note window', error);
    return false;
  }
}
