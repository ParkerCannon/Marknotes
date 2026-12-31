import { NOTE_COLORS, isNoteColor, normalizeNoteColor } from './noteColors';

interface ColorPickerProps {
  current: string | null;
  onChoose: (color: string | null) => void;
  title?: string;
  clearLabel?: string;
}

export default function ColorPicker({
  current,
  onChoose,
  title = 'Color',
  clearLabel = 'None',
}: ColorPickerProps) {
  const normalized = isNoteColor(current) ? normalizeNoteColor(current) : null;
  return (
    <div className="color-picker-popover" role="menu" aria-label={title}>
      <span className="color-popover-title">{title}</span>
      <div className="color-swatches">
        {NOTE_COLORS.map((option) => (
          <button
            key={option.value}
            type="button"
            role="menuitemradio"
            aria-checked={normalized === option.value}
            className={`color-swatch ${normalized === option.value ? 'is-selected' : ''}`}
            style={{ backgroundColor: option.value }}
            title={option.label}
            aria-label={`${option.label} (${option.value})`}
            onClick={() => onChoose(option.value)}
          />
        ))}
      </div>
      <button
        type="button"
        role="menuitemradio"
        aria-checked={normalized === null}
        className="link-button color-clear"
        onClick={() => onChoose(null)}
      >
        {clearLabel}
      </button>
    </div>
  );
}
