import { EditorSelection, Prec, type EditorState } from '@codemirror/state';
import { keymap, type Command } from '@codemirror/view';

export interface FormatAction {
  id: string;
  label: string;
  icon: string;
  shortcut: string;
  command: Command;
}

function selectedLineNumbers(state: EditorState): number[] {
  const numbers = new Set<number>();
  for (const range of state.selection.ranges) {
    const start = state.doc.lineAt(range.from).number;
    const end = state.doc.lineAt(range.to).number;
    for (let n = start; n <= end; n += 1) numbers.add(n);
  }
  return [...numbers];
}

function toggleWrap(marker: string, placeholder: string): Command {
  return (view) => {
    const { state } = view;
    const changes = state.changeByRange((range) => {
      const { from, to } = range;
      const before = state.sliceDoc(Math.max(0, from - marker.length), from);
      const after = state.sliceDoc(to, Math.min(state.doc.length, to + marker.length));
      if (before === marker && after === marker) {
        return {
          changes: [
            { from: from - marker.length, to: from, insert: '' },
            { from: to, to: to + marker.length, insert: '' },
          ],
          range: EditorSelection.range(from - marker.length, to - marker.length),
        };
      }
      const selected = state.sliceDoc(from, to) || placeholder;
      return {
        changes: { from, to, insert: `${marker}${selected}${marker}` },
        range: EditorSelection.range(from + marker.length, from + marker.length + selected.length),
      };
    });
    view.dispatch(changes);
    view.focus();
    return true;
  };
}

function toggleLinePrefix(prefix: string, pattern: RegExp): Command {
  return (view) => {
    const { state } = view;
    const lines = selectedLineNumbers(state);
    const allPrefixed = lines.every((n) => pattern.test(state.doc.line(n).text));
    const changes = lines.map((n) => {
      const line = state.doc.line(n);
      if (allPrefixed) {
        const match = line.text.match(pattern);
        return { from: line.from, to: line.from + (match?.[0].length ?? 0), insert: '' };
      }
      const existing = line.text.match(/^\s*[-*+]\s+\[[ xX]\]\s+/);
      const from = existing ? line.from + existing[0].length : line.from;
      return { from, to: from, insert: prefix };
    });
    view.dispatch({ changes });
    view.focus();
    return true;
  };
}

function setHeading(level: number): Command {
  const prefix = `${'#'.repeat(level)} `;
  return (view) => {
    const { state } = view;
    const changes = selectedLineNumbers(state).map((n) => {
      const line = state.doc.line(n);
      const existing = line.text.match(/^#{1,6}\s+/);
      if (existing && existing[0] === prefix) {
        return { from: line.from, to: line.from + existing[0].length, insert: '' };
      }
      const start = existing ? line.from + existing[0].length : line.from;
      return { from: line.from, to: start, insert: prefix };
    });
    view.dispatch({ changes });
    view.focus();
    return true;
  };
}

const insertLink: Command = (view) => {
  const { state } = view;
  const changes = state.changeByRange((range) => {
    const label = state.sliceDoc(range.from, range.to) || 'link text';
    const insert = `[${label}](url)`;
    const urlStart = range.from + label.length + 3;
    return {
      changes: { from: range.from, to: range.to, insert },
      range: EditorSelection.range(urlStart, urlStart + 3),
    };
  });
  view.dispatch(changes);
  view.focus();
  return true;
};

const insertCodeBlock: Command = (view) => {
  const { state } = view;
  const lines = selectedLineNumbers(state);
  const from = state.doc.line(lines[0]).from;
  const to = state.doc.line(lines[lines.length - 1]).to;
  const body = state.sliceDoc(from, to) || 'code';
  view.dispatch({
    changes: { from, to, insert: `\`\`\`\n${body}\n\`\`\`` },
    selection: EditorSelection.range(from + 4, from + 4 + body.length),
  });
  view.focus();
  return true;
};

export const FORMAT_ACTIONS: FormatAction[] = [
  { id: 'bold', label: 'Bold', icon: 'B', shortcut: 'Ctrl+B', command: toggleWrap('**', 'bold text') },
  { id: 'italic', label: 'Italic', icon: 'I', shortcut: 'Ctrl+I', command: toggleWrap('*', 'italic text') },
  { id: 'strike', label: 'Strikethrough', icon: 'S', shortcut: 'Ctrl+Shift+X', command: toggleWrap('~~', 'struck text') },
  { id: 'code', label: 'Inline code', icon: '</>', shortcut: 'Ctrl+E', command: toggleWrap('`', 'code') },
  { id: 'codeblock', label: 'Code block', icon: '```', shortcut: 'Ctrl+Shift+C', command: insertCodeBlock },
  { id: 'link', label: 'Link', icon: '🔗', shortcut: 'Ctrl+K', command: insertLink },
  { id: 'h1', label: 'Heading 1', icon: 'H1', shortcut: 'Ctrl+Alt+1', command: setHeading(1) },
  { id: 'h2', label: 'Heading 2', icon: 'H2', shortcut: 'Ctrl+Alt+2', command: setHeading(2) },
  { id: 'h3', label: 'Heading 3', icon: 'H3', shortcut: 'Ctrl+Alt+3', command: setHeading(3) },
  { id: 'quote', label: 'Quote', icon: '❝', shortcut: 'Ctrl+Shift+Q', command: toggleLinePrefix('> ', /^>\s?/) },
  { id: 'bullet', label: 'Bullet list', icon: '•', shortcut: 'Ctrl+Shift+8', command: toggleLinePrefix('- ', /^[-*+]\s+/) },
  { id: 'ordered', label: 'Numbered list', icon: '1.', shortcut: 'Ctrl+Shift+7', command: toggleLinePrefix('1. ', /^\d+[.)]\s+/) },
  { id: 'task', label: 'Task list', icon: '☑', shortcut: 'Ctrl+Shift+T', command: toggleLinePrefix('- [ ] ', /^[-*+]\s+\[[ xX]\]\s+/) },
];

export const formatKeymap = Prec.highest(keymap.of([
  { key: 'Mod-b', run: FORMAT_ACTIONS[0].command },
  { key: 'Mod-i', run: FORMAT_ACTIONS[1].command },
  { key: 'Mod-Shift-x', run: FORMAT_ACTIONS[2].command },
  { key: 'Mod-e', run: FORMAT_ACTIONS[3].command },
  { key: 'Mod-Shift-c', run: FORMAT_ACTIONS[4].command },
  { key: 'Mod-k', run: FORMAT_ACTIONS[5].command },
  { key: 'Mod-Shift-q', run: FORMAT_ACTIONS[9].command },
  { key: 'Mod-Shift-8', run: FORMAT_ACTIONS[10].command },
  { key: 'Mod-Shift-7', run: FORMAT_ACTIONS[11].command },
  { key: 'Mod-Shift-t', run: FORMAT_ACTIONS[12].command },
  ...[1, 2, 3, 4, 5, 6].map((level) => ({
    key: `Mod-Alt-${level}`,
    run: setHeading(level),
  })),
]));
