import { useEffect, useRef } from 'react';
import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { basicSetup } from 'codemirror';
import { markdown } from '@codemirror/lang-markdown';

interface EditorProps {
  path: string;
  content: string;
  focusToken: number;
  onChange: (path: string, content: string) => void;
  onFlush: (path: string, content: string) => void;
}

const theme = EditorView.theme(
  {
    '&': {
      height: '100%',
      backgroundColor: 'transparent',
      color: '#262822',
      fontSize: '16px',
    },
    '.cm-scroller': {
      fontFamily: '"Inter", ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
      lineHeight: '1.75',
      padding: '28px 32px 160px',
    },
    '.cm-content': { caretColor: '#4f6f52', maxWidth: '820px', margin: '0 auto' },
    '.cm-cursor, .cm-dropCursor': { borderLeftColor: '#4f6f52' },
    '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection': {
      backgroundColor: '#dce7dc',
    },
    '.cm-gutters': { backgroundColor: 'transparent', color: '#9a9c94', border: 'none' },
    '.cm-activeLine': { backgroundColor: 'rgba(79, 111, 82, 0.055)' },
    '.cm-activeLineGutter': { backgroundColor: 'transparent' },
    '.cm-panels': { backgroundColor: '#f7f6f3', color: '#262822' },
    '.cm-tooltip': {
      backgroundColor: '#ffffff',
      border: '1px solid #deddd7',
      borderRadius: '10px',
      boxShadow: '0 12px 30px rgba(38, 40, 34, 0.12)',
    },
  },
  { dark: false },
);

export default function Editor({ path, content, focusToken, onChange, onFlush }: EditorProps) {
  const host = useRef<HTMLDivElement | null>(null);
  const view = useRef<EditorView | null>(null);
  const onChangeRef = useRef(onChange);
  const onFlushRef = useRef(onFlush);
  const latest = useRef(content);

  onChangeRef.current = onChange;
  onFlushRef.current = onFlush;
  latest.current = content;

  useEffect(() => {
    if (!host.current) return;

    const state = EditorState.create({
      doc: content,
      extensions: [
        basicSetup,
        markdown(),
        EditorView.lineWrapping,
        theme,
        EditorView.updateListener.of((update) => {
          if (!update.docChanged) return;
          const value = update.state.doc.toString();
          latest.current = value;
          onChangeRef.current(path, value);
        }),
      ],
    });

    const instance = new EditorView({ state, parent: host.current });
    view.current = instance;

    return () => {
      onFlushRef.current(path, latest.current);
      instance.destroy();
      view.current = null;
    };
    // Recreate the editor only when switching notes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path]);

  useEffect(() => {
    if (focusToken > 0) view.current?.focus();
  }, [focusToken]);

  return <div className="editor-host" ref={host} />;
}
