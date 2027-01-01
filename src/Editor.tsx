import { useEffect, useRef } from 'react';
import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { tags } from '@lezer/highlight';
import { basicSetup } from 'codemirror';
import { markdown } from '@codemirror/lang-markdown';
import { FORMAT_ACTIONS, formatKeymap } from './formatting';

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
      color: 'var(--text)',
      fontSize: '16px',
    },
    '.cm-scroller': {
      fontFamily: '"Inter", ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
      lineHeight: '1.75',
      padding: '28px 32px 160px',
    },
    '.cm-content': { caretColor: 'var(--editor-caret)', maxWidth: '820px', margin: '0 auto' },
    '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--editor-caret)' },
    '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection': {
      backgroundColor: 'var(--editor-selection)',
    },
    '.cm-gutters': { backgroundColor: 'transparent', color: 'var(--editor-gutter)', border: 'none' },
    '.cm-activeLine': { backgroundColor: 'var(--editor-active-line)' },
    '.cm-activeLineGutter': { backgroundColor: 'transparent' },
    '.cm-panels': { backgroundColor: 'var(--bg)', color: 'var(--text)' },
    '.cm-tooltip': {
      backgroundColor: 'var(--surface)',
      border: '1px solid var(--border)',
      borderRadius: '10px',
      boxShadow: 'var(--shadow-tooltip)',
    },
    '.cm-selectionMatch': { backgroundColor: 'var(--editor-selection-match)' },
    '.cm-matchingBracket': {
      backgroundColor: 'var(--editor-matching-bracket)',
      outline: '1px solid var(--editor-matching-bracket)',
    },
  },
  { dark: false },
);

const highlightStyle = HighlightStyle.define([
  { tag: tags.heading, color: 'var(--syntax-heading)', fontWeight: '700' },
  { tag: tags.strong, color: 'var(--syntax-strong)', fontWeight: '700' },
  { tag: tags.emphasis, fontStyle: 'italic' },
  { tag: tags.strikethrough, textDecoration: 'line-through' },
  { tag: [tags.link, tags.url], color: 'var(--syntax-link)', textDecoration: 'underline' },
  { tag: tags.monospace, color: 'var(--syntax-code)' },
  { tag: tags.quote, color: 'var(--syntax-quote)', fontStyle: 'italic' },
  { tag: tags.list, color: 'var(--syntax-list)' },
  { tag: [tags.contentSeparator, tags.meta, tags.processingInstruction], color: 'var(--syntax-meta)' },
  { tag: tags.comment, color: 'var(--syntax-comment)', fontStyle: 'italic' },
  { tag: tags.keyword, color: 'var(--syntax-keyword)' },
  { tag: [tags.string, tags.character, tags.attributeValue], color: 'var(--syntax-string)' },
  { tag: [tags.number, tags.integer, tags.float, tags.bool, tags.null, tags.atom], color: 'var(--syntax-number)' },
  { tag: [tags.typeName, tags.className, tags.namespace], color: 'var(--syntax-type)' },
  { tag: [tags.propertyName, tags.attributeName, tags.labelName], color: 'var(--syntax-property)' },
  { tag: [tags.operator, tags.operatorKeyword], color: 'var(--syntax-operator)' },
  { tag: [tags.variableName, tags.definition(tags.variableName)], color: 'var(--syntax-strong)' },
  { tag: [tags.punctuation, tags.bracket], color: 'var(--syntax-punctuation)' },
  { tag: tags.invalid, color: 'var(--danger)', textDecoration: 'underline wavy' },
]);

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
        formatKeymap,
        basicSetup,
        markdown(),
        EditorView.lineWrapping,
        theme,
        syntaxHighlighting(highlightStyle),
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

  return (
    <div className="editor-shell">
      <div className="format-toolbar" role="toolbar" aria-label="Formatting">
        {FORMAT_ACTIONS.map((action, index) => (
          <button
            key={action.id}
            type="button"
            className={`format-button ${index === 5 || index === 6 ? 'is-separated' : ''}`}
            title={`${action.label} (${action.shortcut})`}
            aria-label={`${action.label} (${action.shortcut})`}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
              const instance = view.current;
              if (!instance) return;
              instance.focus();
              action.command(instance);
            }}
          >
            {action.icon}
          </button>
        ))}
      </div>
      <div className="editor-host" ref={host} />
    </div>
  );
}
