import type { UpdatePhase } from './useUpdater';

interface UpdateButtonProps {
  version: string;
  phase: UpdatePhase;
  onCheck: () => void;
  onInstall: () => void;
  onRetry: () => void;
}

function UpdateIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M12 3v12" />
      <path d="m7.5 10.5 4.5 4.5 4.5-4.5" />
      <path d="M5 20h14" />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="9" />
      <path d="m8.2 12.3 2.6 2.6 5-5.4" />
    </svg>
  );
}

function AlertIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7.5v5.2" />
      <path d="M12 16.3h.01" />
    </svg>
  );
}

export default function UpdateButton({
  version,
  phase,
  onCheck,
  onInstall,
  onRetry,
}: UpdateButtonProps) {
  const versionLabel = version ? `v${version}` : 'Marknotes';

  if (phase.kind === 'available') {
    const label = `Update to v${phase.version}`;
    return (
      <button
        className="update-button is-available"
        onClick={onInstall}
        title={phase.notes || `Install Marknotes ${phase.version}`}
        aria-label={label}
      >
        <UpdateIcon />
        <span className="update-label-full">{label}</span>
        <span className="update-label-compact">v{phase.version}</span>
      </button>
    );
  }

  if (phase.kind === 'checking') {
    return (
      <button
        className="update-button is-progress"
        disabled
        aria-busy="true"
        title="Checking for updates…"
        aria-label="Checking for updates"
      >
        <span className="update-spinner" aria-hidden="true" />
        <span className="update-label-full">Checking…</span>
      </button>
    );
  }

  if (phase.kind === 'downloading') {
    const label = `Downloading update${phase.percent === null ? '…' : ` ${phase.percent}%`}`;
    return (
      <button
        className="update-button is-progress"
        disabled
        aria-busy="true"
        title={label}
        aria-label={label}
      >
        <span className="update-spinner" aria-hidden="true" />
        <span className="update-label-full">{label}</span>
        {phase.percent !== null && <span className="update-label-compact">{phase.percent}%</span>}
      </button>
    );
  }

  if (phase.kind === 'installing') {
    return (
      <button
        className="update-button is-progress"
        disabled
        aria-busy="true"
        title="Installing update…"
        aria-label="Installing update"
      >
        <span className="update-spinner" aria-hidden="true" />
        <span className="update-label-full">Installing…</span>
      </button>
    );
  }

  if (phase.kind === 'error') {
    const title = phase.source === 'install' ? 'Update install failed' : 'Update check failed';
    return (
      <button
        className="icon-button update-icon-button is-error"
        onClick={onRetry}
        title={`${title}: ${phase.message}. Click to retry.`}
        aria-label={`${title}. Retry: ${phase.message}`}
      >
        <AlertIcon />
      </button>
    );
  }

  if (phase.kind === 'current') {
    return (
      <button
        className="icon-button update-icon-button is-current"
        onClick={onCheck}
        title={`Marknotes ${versionLabel} is up to date · Check again`}
        aria-label="Marknotes is up to date. Check for updates again"
      >
        <CheckIcon />
      </button>
    );
  }

  return (
    <button
      className="icon-button update-icon-button"
      onClick={onCheck}
      title={`Check for updates · ${versionLabel}`}
      aria-label="Check for updates"
    >
      <UpdateIcon />
    </button>
  );
}
