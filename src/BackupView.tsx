import { useCallback, useEffect, useState } from 'react';
import { open } from '@tauri-apps/plugin-dialog';
import { api } from './api';
import type { BackupEncryption, BackupMode, BackupSettings, BackupStatus, VaultInfo } from './types';

interface BackupViewProps {
  root: string;
  onStatus: (status: string) => void;
  onVaultOpened: (info: VaultInfo) => void;
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export default function BackupView({ root, onStatus, onVaultOpened }: BackupViewProps) {
  const [settings, setSettings] = useState<BackupSettings | null>(null);
  const [status, setStatus] = useState<BackupStatus | null>(null);
  const [folder, setFolder] = useState('');
  const [enabled, setEnabled] = useState(false);
  const [mode, setMode] = useState<BackupMode>('daily');
  const [passphraseUnlocked, setPassphraseUnlocked] = useState(false);
  const [passphraseInput, setPassphraseInput] = useState('');
  const [restorePassphrase, setRestorePassphrase] = useState('');
  const [identityInput, setIdentityInput] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const current = await api.backupSettings();
    setSettings(current);
    setFolder(current.folder);
    setEnabled(current.enabled);
    setMode(current.mode);
    setPassphraseUnlocked(await api.backupPassphraseStatus());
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

  const exportCopy = async () => {
    try {
      const target = await open({
        directory: true,
        multiple: false,
        title: 'Choose an empty folder for the vault copy',
      });
      if (typeof target !== 'string') return;
      setBusy(true);
      const result = await api.exportVault(root, target);
      onStatus(`Copied ${result.files} files and ${result.folders} folders to ${result.path}`);
    } catch (error) {
      onStatus(`Export failed: ${message(error)}`);
    } finally {
      setBusy(false);
    }
  };

  const unlockPassphrase = async () => {
    setBusy(true);
    try {
      await api.unlockBackupPassphrase(passphraseInput);
      setPassphraseUnlocked(true);
      setPassphraseInput('');
      onStatus('Backup passphrase unlocked for this session');
    } catch (error) {
      onStatus(`Could not unlock passphrase: ${message(error)}`);
    } finally {
      setBusy(false);
    }
  };

  const lockPassphrase = async () => {
    try {
      await api.lockBackupPassphrase();
      setPassphraseUnlocked(false);
      onStatus('Backup passphrase cleared from memory');
    } catch (error) {
      onStatus(`Could not lock passphrase: ${message(error)}`);
    }
  };

  const changeEncryption = async (encryption: BackupEncryption) => {
    setBusy(true);
    try {
      const current = await api.setBackupEncryption(encryption);
      setSettings(current);
      onStatus(
        encryption === 'passphrase'
          ? 'New backups use your passphrase'
          : 'New backups use the recovery identity',
      );
      setStatus(await api.backupStatus(root));
    } catch (error) {
      onStatus(`Could not change encryption: ${message(error)}`);
    } finally {
      setBusy(false);
    }
  };

  const importIdentity = async () => {
    const trimmed = identityInput.trim();
    if (!trimmed) return;
    if (settings && settings.recipient && !window.confirm('Replace the recovery identity on this device?')) return;
    setBusy(true);
    try {
      const current = await api.importRecoveryIdentity(trimmed);
      setSettings(current);
      setIdentityInput('');
      onStatus('Recovery identity imported');
    } catch (error) {
      onStatus(`Could not import recovery identity: ${message(error)}`);
    } finally {
      setBusy(false);
    }
  };

  const restorePassphraseValue = () => restorePassphrase.trim() || null;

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
      const result = await api.restoreBackup(archive, target, restorePassphraseValue());
      onStatus(result);
      if (window.confirm(`${result}. Open the restored vault now?`)) {
        onVaultOpened(await api.openVault(target));
      }
    } catch (error) {
      onStatus(`Restore failed: ${message(error)}`);
    } finally {
      setBusy(false);
    }
  };

  const restoreLatest = async () => {
    try {
      const chosen = await open({
        directory: true,
        multiple: false,
        title: 'Choose the folder containing encrypted backups',
      });
      if (typeof chosen !== 'string') return;
      const target = await open({
        directory: true,
        multiple: false,
        title: 'Choose an empty restore folder',
      });
      if (typeof target !== 'string') return;
      if (!window.confirm(`Restore the latest backup set into ${target}? The folder must be empty.`)) return;
      setBusy(true);
      const result = await api.restoreLatestBackup(chosen, target, restorePassphraseValue());
      onStatus(result);
      setStatus(await api.backupStatus(root));
      if (window.confirm(`${result}. Open the restored vault now?`)) {
        onVaultOpened(await api.openVault(target));
      }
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
        <button className="button subtle" onClick={() => void exportCopy()} disabled={busy}>
          Export vault copy
        </button>
        <button className="button subtle" onClick={() => void restore()} disabled={busy}>
          Restore…
        </button>
        <button className="button subtle" onClick={() => void restoreLatest()} disabled={busy}>
          Restore latest…
        </button>
        <button className="button subtle" onClick={() => void load().catch((error: unknown) => onStatus(message(error)))} disabled={busy}>
          Refresh
        </button>
        <span className="toolbar-note">Encrypted locally · stored in a folder you choose</span>
      </div>

      <div className="backup-body">
        <section className="backup-card">
          <div className="backup-card-head">
            <h2>Keep your notes safe</h2>
            <span>Local files</span>
          </div>
          <p className="backup-intro">
            Your notes are plain <code>.md</code> files in this folder:
          </p>
          <div className="backup-row">
            <div>
              <strong>Current vault</strong>
              <small>Reinstalling Marknotes does not delete this folder.</small>
            </div>
            <div className="backup-row-actions">
              <code title={root}>{root}</code>
              <button className="button subtle" onClick={() => void copy(root, 'Vault path')}>
                Copy path
              </button>
            </div>
          </div>
          <p className="backup-intro">
            To move to another device, use <strong>Export vault copy</strong> for a plain folder you can open anywhere,
            or point <strong>Restore latest…</strong> at your encrypted backup folder.
          </p>
        </section>

        <section className="backup-card">
          <div className="backup-card-head">
            <h2>Encrypted backups</h2>
            <span>Age · zstd</span>
          </div>
          <p className="backup-intro">
            Backups are written outside the vault as encrypted archives. Empty folders are included.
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

          <label className="backup-row">
            <div>
              <strong>Encryption</strong>
              <small>Passphrases work on any device without copying a key.</small>
            </div>
            <select
              value={settings?.encryption ?? 'identity'}
              onChange={(event) => void changeEncryption(event.target.value as BackupEncryption)}
              disabled={busy}
            >
              <option value="identity">Recovery identity</option>
              <option value="passphrase">Passphrase</option>
            </select>
          </label>

          <div className="backup-row backup-passphrase-row">
            <div>
              <strong>{passphraseUnlocked ? 'Passphrase unlocked' : 'Unlock passphrase'}</strong>
              <small>
                {passphraseUnlocked
                  ? 'Kept in memory until Marknotes closes; never saved to disk.'
                  : 'Required for passphrase-encrypted backups and auto backups.'}
              </small>
            </div>
            <div className="backup-row-actions">
              {passphraseUnlocked ? (
                <button className="button subtle" onClick={() => void lockPassphrase()} disabled={busy}>
                  Lock
                </button>
              ) : (
                <>
                  <input
                    type="password"
                    className="backup-input"
                    value={passphraseInput}
                    onChange={(event) => setPassphraseInput(event.target.value)}
                    placeholder="Enter passphrase"
                    aria-label="Backup passphrase"
                  />
                  <button
                    className="button subtle"
                    onClick={() => void unlockPassphrase()}
                    disabled={busy || !passphraseInput}
                  >
                    Unlock
                  </button>
                </>
              )}
            </div>
          </div>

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

          <div className="backup-row backup-import-row">
            <div>
              <strong>Import recovery key</strong>
              <small>Paste a copied identity to decrypt backups on this device.</small>
            </div>
            <div className="backup-row-actions">
              <input
                type="password"
                className="backup-input"
                value={identityInput}
                onChange={(event) => setIdentityInput(event.target.value)}
                placeholder="AGE-SECRET-KEY-1…"
                aria-label="Recovery identity"
              />
              <button
                className="button subtle"
                onClick={() => void importIdentity()}
                disabled={busy || !identityInput.trim()}
              >
                Import
              </button>
            </div>
          </div>
        </section>

        <section className="backup-card">
          <div className="backup-card-head">
            <h2>Restore</h2>
            <span>Local only</span>
          </div>
          <label className="backup-row">
            <div>
              <strong>Passphrase for restore</strong>
              <small>Leave blank to use the passphrase unlocked above.</small>
            </div>
            <input
              type="password"
              className="backup-input"
              value={restorePassphrase}
              onChange={(event) => setRestorePassphrase(event.target.value)}
              placeholder="Passphrase (if needed)"
              aria-label="Restore passphrase"
            />
          </label>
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
