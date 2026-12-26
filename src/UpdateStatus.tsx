import type { UpdatePhase } from './useUpdater';

interface UpdateStatusProps {
  version: string;
  phase: UpdatePhase;
}

export default function UpdateStatus({ version, phase }: UpdateStatusProps) {
  const versionLabel = version ? `v${version}` : 'Marknotes';

  let text: string;
  let tone = '';
  let title: string | undefined;

  switch (phase.kind) {
    case 'checking':
      text = 'Checking for updates…';
      break;
    case 'available':
      text = `Update v${phase.version} available`;
      tone = ' is-available';
      break;
    case 'downloading':
      text = `Downloading update${phase.percent === null ? '…' : ` ${phase.percent}%`}`;
      break;
    case 'installing':
      text = 'Installing update…';
      break;
    case 'current':
      text = `Up to date · ${versionLabel}`;
      break;
    case 'error':
      text = phase.source === 'install' ? 'Update install failed' : 'Update check failed';
      tone = ' is-error';
      title = phase.message;
      break;
    default:
      text = versionLabel;
  }

  return (
    <span
      className={`update-status${tone}`}
      role="status"
      aria-live={phase.kind === 'downloading' ? 'off' : 'polite'}
      title={title}
    >
      {text}
    </span>
  );
}
