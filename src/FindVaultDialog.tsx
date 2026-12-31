import { useCallback, useEffect, useState } from 'react';
import { api } from './api';
import type { VaultCandidate } from './types';

interface FindVaultDialogProps {
  onClose: () => void;
  onSelect: (path: string) => Promise<void>;
  onConsolidate: (sources: string[]) => Promise<void>;
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export default function FindVaultDialog({ onClose, onSelect, onConsolidate }: FindVaultDialogProps) {
  const [candidates, setCandidates] = useState<VaultCandidate[] | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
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

  const consolidate = useCallback(async () => {
    if (selected.length === 0) return;
    setBusy(true);
    setError(null);
    try {
      await onConsolidate(selected);
      onClose();
    } catch (cause) {
      setError(message(cause));
    } finally {
      setBusy(false);
    }
  }, [onClose, onConsolidate, selected]);

  const toggle = (path: string) => {
    setSelected((current) =>
      current.includes(path) ? current.filter((item) => item !== path) : [...current, path],
    );
  };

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
          Open a vault, or select several folders to copy into one main <strong>Marknotes</strong> vault. Source folders are left untouched.
        </p>

        <div className="find-candidates">
          {candidates === null ? (
            <p className="find-dialog-empty">Scanning common folders…</p>
          ) : candidates.length === 0 ? (
            <p className="find-dialog-empty">No Markdown folders found automatically. Paste a path below or use Open folder.</p>
          ) : (
            candidates.map((candidate) => (
              <div key={candidate.path} className={`find-candidate ${selected.includes(candidate.path) ? 'is-selected' : ''}`}>
                <label className="find-candidate-check">
                  <input
                    type="checkbox"
                    checked={selected.includes(candidate.path)}
                    onChange={() => toggle(candidate.path)}
                    aria-label={`Select ${candidate.name} for consolidation`}
                  />
                </label>
                <button
                  type="button"
                  className="find-candidate-open"
                  disabled={busy}
                  onClick={() => void choose(candidate.path)}
                  title={`Open ${candidate.path}`}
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
              </div>
            ))
          )}
        </div>

        <div className="find-consolidate-row">
          <button
            type="button"
            className="button primary"
            disabled={busy || selected.length === 0}
            onClick={() => void consolidate()}
          >
            Consolidate {selected.length > 0 ? `${selected.length} folders` : 'selected folders'} into Marknotes
          </button>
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
          <button type="submit" className="button subtle" disabled={busy || !pathInput.trim()}>
            Open
          </button>
        </form>
        {error && <p className="find-dialog-error">{error}</p>}
      </div>
    </div>
  );
}
