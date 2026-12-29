import { useCallback, useEffect, useState } from 'react';
import { api } from './api';
import type { VaultCandidate } from './types';

interface FindVaultDialogProps {
  onClose: () => void;
  onSelect: (path: string) => Promise<void>;
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export default function FindVaultDialog({ onClose, onSelect }: FindVaultDialogProps) {
  const [candidates, setCandidates] = useState<VaultCandidate[] | null>(null);
  const [pathInput, setPathInput] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    api
      .findVaults()
      .then((items) => {
        if (!cancelled) setCandidates(items);
      })
      .catch((cause: unknown) => {
        if (!cancelled) {
          setCandidates([]);
          setError(`Could not scan this device: ${message(cause)}`);
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const choose = useCallback(
    async (path: string) => {
      setBusy(true);
      setError(null);
      try {
        await onSelect(path);
        onClose();
      } catch (cause) {
        setError(message(cause));
      } finally {
        setBusy(false);
      }
    },
    [onClose, onSelect],
  );

  return (
    <div className="find-dialog-backdrop" onClick={onClose}>
      <div
        className="find-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="Find notes on this device"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="find-dialog-head">
          <h2>Find notes on this device</h2>
          <button type="button" className="icon-button" aria-label="Close" onClick={onClose}>
            ×
          </button>
        </div>
        <p className="find-dialog-intro">
          Pick a folder containing Markdown notes, or paste a vault path or Windows search link.
        </p>

        <div className="find-candidates">
          {candidates === null ? (
            <p className="find-dialog-empty">Scanning common folders…</p>
          ) : candidates.length === 0 ? (
            <p className="find-dialog-empty">No Markdown folders found automatically. Paste a path below or use Open folder.</p>
          ) : (
            candidates.map((candidate) => (
              <button
                key={candidate.path}
                type="button"
                className="find-candidate"
                disabled={busy}
                onClick={() => void choose(candidate.path)}
              >
                <span className="find-candidate-head">
                  <strong>{candidate.name}</strong>
                  {candidate.hasObsidian && <span className="find-badge">Obsidian</span>}
                </span>
                <small title={candidate.path}>{candidate.path}</small>
                <span className="find-candidate-counts">
                  {candidate.noteCount} {candidate.noteCount === 1 ? 'note' : 'notes'} · {candidate.folderCount}{' '}
                  {candidate.folderCount === 1 ? 'folder' : 'folders'}
                </span>
              </button>
            ))
          )}
        </div>

        <form
          className="find-path-form"
          onSubmit={(event) => {
            event.preventDefault();
            if (pathInput.trim()) void choose(pathInput.trim());
          }}
        >
          <input
            type="text"
            className="find-path-input"
            value={pathInput}
            onChange={(event) => setPathInput(event.target.value)}
            placeholder="Paste a folder path or search-ms link…"
            aria-label="Vault path or link"
          />
          <button type="submit" className="button primary" disabled={busy || !pathInput.trim()}>
            Open
          </button>
        </form>
        {error && <p className="find-dialog-error">{error}</p>}
      </div>
    </div>
  );
}
