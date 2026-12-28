export interface NoteColorOption {
  value: string;
  label: string;
}

export const NOTE_COLORS: NoteColorOption[] = [
  { value: '#4f6f52', label: 'Forest' },
  { value: '#3f6b8a', label: 'Blue' },
  { value: '#7c4f86', label: 'Violet' },
  { value: '#b5544c', label: 'Rose' },
  { value: '#b57a2e', label: 'Amber' },
  { value: '#2e8476', label: 'Teal' },
  { value: '#6b7280', label: 'Slate' },
  { value: '#c05a8a', label: 'Magenta' },
];

export function isNoteColor(value: unknown): value is string {
  return typeof value === 'string' && /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(value);
}

export function normalizeNoteColor(value: string): string {
  const hex = value.trim().replace(/^#/, '').toLowerCase();
  if (hex.length === 3) {
    return `#${hex[0]}${hex[0]}${hex[1]}${hex[1]}${hex[2]}${hex[2]}`;
  }
  return `#${hex}`;
}
