import { useCallback, useEffect, useState } from 'react';
import { open } from '@tauri-apps/plugin-dialog';
import { api } from './api';
import type { BackupMode, BackupSettings, BackupStatus } from './types';

interface BackupViewProps {
  root: string;
  onStatus: (status: string) => void;
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export default function BackupView({ root, onStatus }: BackupViewProps) {
  const [settings, setSettings] = useState<BackupSettings | null>(null);
  const [status, setStatus] = useState<BackupStatus | null>(null);
  const [folder, setFolder] = useState('');
  const [enabled, setEnabled] = useState(false);
  const [mode, setMode] = useState<BackupMode>('daily');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const current = await api.backupSettings();
    setSettings(current);
    setFolder(current.folder);
    setEnabled(current.enabled);
    setMode(current.mode);
    setStatus(await api.backupStatus(root));
  }, [root]);

  useEffect(() => {
    let cancelled = false;
    load()
      .catch((error: unknown) => {
        if (!cancelled) onStatus(`Could not load backup settings: ${message(error)}`);
      });
    return () => {
      cancelled = true;
    };
  }, [load, onStatus]);

  const apply = async (next: { folder?: string; enabled?: boolean; mode?: BackupMode }) => {
    setBusy(true);
    try {
      const current = await api.configureBackup(
        root,
        next.folder ?? folder,
        next.enabled ?? enabled,
        next.mode ?? mode,
      );
      setSettings(current);
      setFolder(current.folder);
      setEnabled(current.enabled);
      setMode(current.mode);
      setStatus(await api.backupStatus(root));
      onStatus('Backup settings saved');
    } catch (error) {
      onStatus(`Could not save backup settings: ${message(error)}`);
    } finally {
      setBusy(false);
    }
  };

  const chooseFolder = async () => {
    try {
      const selected = await open({
        directory: true,
        multiple: false,
        title: 'Choose encrypted backup folder',
      });
      if (typeof selected !== 'string') return;
      await apply({ folder: selected, enabled: true });
    } catch (error) {
      onStatus(`Could not choose folder: ${message(error)}`);
    }
  };

  const runNow = async () => {
    setBusy(true);
    try {
      const result = await api.backupNow(root, mode);
      onStatus(result.message);
      setStatus(await api.backupStatus(root));
    } catch (error) {
      onStatus(`Backup failed: ${message(error)}`);
    } finally {
      setBusy(false);
    }
  };

  const restore = async () => {
    try {
      const archive = await open({
        multiple: false,
        directory: false,
        filters: [{ name: 'Encrypted Marknotes backup', extensions: ['age'] }],
        title: 'Choose encrypted backup',
      });
      if (typeof archive !== 'string') return;
      const target = await open({
        directory: true,
        multiple: false,
        title: 'Choose an empty restore folder',
      });
      if (typeof target !== 'string') return;
      if (!window.confirm(`Restore into ${target}? The folder must be empty.`)) return;
      setBusy(true);
      const result = await api.restoreBackup(archive, target);
      onStatus(result);
    } catch (error) {
      onStatus(`Restore failed: ${message(error)}`);
    } finally {
      setBusy(false);
    }
  };

  const copy = async (value: string, label: string) => {
    try {
      await navigator.clipboard.writeText(value);
      onStatus(`${label} copied to clipboard`);
    } catch {
      window.prompt(`Copy ${label}:`, value);
    }
  };

  return (
    <div className="backup-view">
      <div className="view-toolbar">
        <button className="button primary" onClick={() => void runNow()} disabled={busy || !folder}>
          {busy ? 'Working…' : 'Back up now'}
        </button>
        <button className="button subtle" onClick={() => void restore()} disabled={busy}>
          Restore…
        </button>
        <button className="button subtle" onClick={() => void load().catch((error: unknown) => onStatus(message(error)))} disabled={busy}>
          Refresh
        </button>
        <span className="toolbar-note">Encrypted locally · stored in a folder you choose</span>
      </div>

      <div className="backup-body">
        <section className="backup-card">
          <div className="backup-card-head">
            <h2>Encrypted backups</h2>
            <span>Age · zstd</span>
          </div>
          <p className="backup-intro">
            Backups are written outside the vault as encrypted archives. Marknotes keeps one
            recovery identity on this device; keep a copy somewhere safe if you want to restore
            on another device.
          </p>

          <div className="backup-row">
            <div>
              <strong>Backup folder</strong>
              <small>A cloud-synced folder works well.</small>
            </div>
            <div className="backup-row-actions">
              <code title={folder}>{folder || 'Not chosen'}</code>
              <button className="button subtle" onClick={() => void chooseFolder()} disabled={busy}>
                Choose
              </button>
            </div>
          </div>

          <label className="backup-row">
            <div>
              <strong>Enabled</strong>
              <small>Create a daily snapshot automatically.</small>
            </div>
            <input
              type="checkbox"
              checked={enabled}
              onChange={(event) => void apply({ enabled: event.target.checked })}
              disabled={busy || !folder}
            />
          </label>

          <label className="backup-row">
            <div>
              <strong>Mode</strong>
              <small>Continuous adds encrypted batches after edits.</small>
            </div>
            <select
              value={mode}
              onChange={(event) => void apply({ mode: event.target.value as BackupMode })}
              disabled={busy}
            >
              <option value="daily">Daily snapshot</option>
              <option value="continuous">Daily + continuous batches</option>
            </select>
          </label>

          {settings && (
            <div className="backup-keys">
              <div>
                <small>Recipient (safe to share)</small>
                <code title={settings.recipient}>{settings.recipient}</code>
                <button className="link-button" onClick={() => void copy(settings.recipient, 'Recipient')}>
                  Copy recipient
                </button>
              </div>
              <div>
                <small>Recovery identity (keep secret)</small>
                <code>{settings.identity.slice(0, 24)}…</code>
                <button
                  className="link-button danger"
                  onClick={() => {
                    if (window.confirm('Copy the secret recovery identity? Store it securely.')) {
                      void copy(settings.identity, 'Recovery identity');
                    }
                  }}
                >
                  Copy recovery key
                </button>
              </div>
            </div>
          )}
        </section>

        <section className="backup-card">
          <div className="backup-card-head">
            <h2>Status</h2>
            <span>Local only</span>
          </div>
          <dl className="backup-stats">
            <div>
              <dt>Backups</dt>
              <dd>{status ? (status.enabled ? 'Enabled' : 'Disabled') : 'Loading…'}</dd>
            </div>
            <div>
              <dt>Snapshots</dt>
              <dd>{status?.snapshotCount ?? 0}</dd>
            </div>
            <div>
              <dt>Incremental batches</dt>
              <dd>{status?.batchCount ?? 0}</dd>
            </div>
            <div>
              <dt>Pending changes</dt>
              <dd>{status?.pendingChanges ?? 0}</dd>
            </div>
            <div>
              <dt>Last snapshot</dt>
              <dd>{status?.lastSnapshot ?? 'Never'}</dd>
            </div>
            <div>
              <dt>Last batch</dt>
              <dd>{status?.lastBatch ?? 'Never'}</dd>
            </div>
          </dl>
        </section>
      </div>
    </div>
  );
}
