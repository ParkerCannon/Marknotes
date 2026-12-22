import { useEffect, useMemo, useRef, useState } from 'react';
import DOMPurify from 'dompurify';
import { Marked, type Tokens } from 'marked';
import { openUrl } from '@tauri-apps/plugin-opener';
import { api } from './api';
import type { NoteMeta } from './types';

interface PreviewProps {
  root: string | null;
  path: string;
  content: string;
  notes: NoteMeta[];
  heading?: string | null;
  onOpenNote: (path: string, heading?: string | null) => void;
  onStatus?: (status: string) => void;
}

interface EmbedEntry {
  status: 'ready' | 'missing';
  content?: string;
}

interface RenderContext {
  notes: NoteMeta[];
  embeds: Record<string, EmbedEntry>;
  includeEmbeds: boolean;
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function stripFrontmatter(content: string): string {
  const match = /^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/.exec(content);
  return match ? content.slice(match[0].length) : content;
}

function normalizeKey(value: string): string {
  return value.trim().replace(/\\/g, '/').replace(/^\.?\//, '').toLowerCase();
}

function resolveNotePath(rawTarget: string, notes: NoteMeta[]): string | null {
  const target = rawTarget.split('|')[0]?.split('#')[0]?.trim() ?? '';
  const key = normalizeKey(target).replace(/\.md$/, '');
  if (!key) return null;

  const exact = notes.find((note) => normalizeKey(note.path).replace(/\.md$/, '') === key);
  if (exact) return exact.path;

  const match = notes.find((note) => {
    const stem = note.path.split('/').pop()?.replace(/\.md$/i, '') ?? '';
    return normalizeKey(stem) === key || normalizeKey(note.title) === key;
  });
  return match?.path ?? null;
}

function slugify(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^\p{L}\p{N}_-]/gu, '');
}

function stripInlineCode(line: string): string {
  return line.replace(/`+[^`]*`+/g, '');
}

function extractEmbedTargets(content: string): string[] {
  const targets = new Set<string>();
  let fence: string | null = null;

  for (const line of stripFrontmatter(content).split(/\r?\n/)) {
    const fenceMatch = /^\s*(`{3,}|~{3,})/.exec(line);
    if (fenceMatch) {
      const marker = fenceMatch[1][0];
      if (!fence) fence = marker;
      else if (fence === marker) fence = null;
      continue;
    }
    if (fence) continue;

    for (const match of stripInlineCode(line).matchAll(/!\[\[([^\[\]\n]+)\]\]/g)) {
      const target = match[1].split('|')[0]?.split('#')[0]?.trim() ?? '';
      if (target) targets.add(target);
    }
  }

  return [...targets];
}

function renderWikilink(token: Tokens.Generic, context: RenderContext): string {
  const target = String(token.target ?? '');
  const heading = String(token.heading ?? '');
  const alias = String(token.alias ?? '');
  const embed = Boolean(token.embed);
  const resolved = resolveNotePath(target, context.notes);

  if (!resolved) {
    return `<span class="wikilink is-missing" title="Note not found: ${escapeHtml(target)}">${escapeHtml(alias || target)}</span>`;
  }

  const note = context.notes.find((item) => item.path === resolved);
  const title = note?.title ?? alias ?? target;
  const headingAttr = heading ? ` data-heading="${escapeHtml(heading)}"` : '';

  if (embed && context.includeEmbeds) {
    const anchor = `<a href="#" class="note-embed-link" data-note-path="${escapeHtml(resolved)}"${headingAttr}>${escapeHtml(alias || title)}</a>`;
    const entry = context.embeds[resolved];
    if (!entry) {
      return `<div class="note-embed is-loading"><div class="note-embed-head">${anchor}</div><div class="note-embed-placeholder">Loading note…</div></div>`;
    }
    if (entry.status === 'missing' || entry.content === undefined) {
      return `<div class="note-embed is-missing"><div class="note-embed-head">${anchor}</div><div class="note-embed-placeholder">This note could not be loaded.</div></div>`;
    }
    const body = renderMarkdown(entry.content, { ...context, includeEmbeds: false });
    return `<div class="note-embed"><div class="note-embed-head">${anchor}</div><div class="note-embed-body">${body}</div></div>`;
  }

  const display = alias || (heading ? `${target}#${heading}` : target);
  return `<a href="#" class="wikilink" data-note-path="${escapeHtml(resolved)}"${headingAttr}>${escapeHtml(display)}</a>`;
}

function enhanceHtml(html: string, notes: NoteMeta[]): string {
  const doc = new DOMParser().parseFromString(html, 'text/html');

  for (const quote of Array.from(doc.querySelectorAll('blockquote'))) {
    const first = Array.from(quote.children).find((child) => child.tagName === 'P') as
      | HTMLElement
      | undefined;
    if (!first) continue;

    const marker = /^\s*\[!([A-Za-z0-9_-]+)\][+-]?/.exec(first.innerHTML);
    if (!marker) continue;

    const type = marker[1].toLowerCase();
    const rest = first.innerHTML.slice(marker[0].length);
    const newline = rest.indexOf('\n');
    const titleHtml = (newline === -1 ? rest : rest.slice(0, newline)).trim();
    const bodyHtml = (newline === -1 ? '' : rest.slice(newline + 1)).trim();

    const title = doc.createElement('div');
    title.className = 'callout-title';
    title.innerHTML = titleHtml || escapeHtml(type.charAt(0).toUpperCase() + type.slice(1));

    quote.classList.add('callout', `callout-${type}`);
    quote.insertBefore(title, first);
    if (bodyHtml) first.innerHTML = bodyHtml;
    else first.remove();
  }

  const usedIds = new Map<string, number>();
  for (const heading of Array.from(doc.querySelectorAll('h1, h2, h3, h4, h5, h6'))) {
    const base = slugify(heading.textContent ?? '') || 'section';
    const count = usedIds.get(base) ?? 0;
    usedIds.set(base, count + 1);
    heading.id = count === 0 ? base : `${base}-${count}`;
  }

  for (const anchor of Array.from(doc.querySelectorAll('a[href]'))) {
    if (anchor.hasAttribute('data-note-path') || anchor.hasAttribute('data-note-target')) continue;

    const href = anchor.getAttribute('href') ?? '';
    if (!href || href.startsWith('#') || href.startsWith('//')) continue;
    if (/^[a-z][a-z0-9+.-]*:/i.test(href)) continue;

    const hashIndex = href.indexOf('#');
    const rawPath = hashIndex === -1 ? href : href.slice(0, hashIndex);
    const rawHeading = hashIndex === -1 ? '' : href.slice(hashIndex + 1);
    let decodedPath = rawPath;
    let decodedHeading = rawHeading;
    try {
      decodedPath = decodeURIComponent(rawPath);
      decodedHeading = decodeURIComponent(rawHeading);
    } catch {
      // Keep the raw path if it contains invalid escape sequences.
    }

    const resolved = resolveNotePath(decodedPath, notes);
    anchor.setAttribute('href', '#');
    anchor.classList.add('wikilink');
    if (decodedHeading) anchor.setAttribute('data-heading', decodedHeading);

    if (resolved) {
      anchor.setAttribute('data-note-path', resolved);
    } else {
      anchor.setAttribute('data-note-target', decodedPath);
      anchor.classList.add('is-missing');
      anchor.setAttribute('title', `Note not found: ${decodedPath}`);
    }
  }

  return doc.body.innerHTML;
}

function renderMarkdown(source: string, context: RenderContext): string {
  const marked = new Marked({ gfm: true, breaks: false });
  marked.use({
    extensions: [
      {
        name: 'wikilink',
        level: 'inline',
        start(src) {
          const index = src.search(/!?\[\[/);
          return index < 0 ? undefined : index;
        },
        tokenizer(src) {
          const match = /^(!?)\[\[([^\[\]\n]+)\]\]/.exec(src);
          if (!match) return undefined;

          const inner = match[2];
          const pipe = inner.indexOf('|');
          const targetAndHeading = pipe === -1 ? inner : inner.slice(0, pipe);
          const alias = pipe === -1 ? '' : inner.slice(pipe + 1).trim();
          const hash = targetAndHeading.indexOf('#');
          const target = (hash === -1 ? targetAndHeading : targetAndHeading.slice(0, hash)).trim();
          const heading = hash === -1 ? '' : targetAndHeading.slice(hash + 1).trim();
          if (!target) return undefined;

          return {
            type: 'wikilink',
            raw: match[0],
            embed: match[1] === '!',
            target,
            heading,
            alias,
          } satisfies Tokens.Generic;
        },
        renderer(token) {
          return renderWikilink(token, context);
        },
      },
    ],
  });

  const html = marked.parse(stripFrontmatter(source), { async: false }) as string;
  return enhanceHtml(html, context.notes);
}

export default function Preview({
  root,
  path,
  content,
  notes,
  heading,
  onOpenNote,
  onStatus,
}: PreviewProps) {
  const containerRef = useRef<HTMLElement | null>(null);
  const mounted = useRef(true);
  const requested = useRef(new Set<string>());
  const [embedCache, setEmbedCache] = useState<Record<string, EmbedEntry>>({});

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const embedTargets = useMemo(() => extractEmbedTargets(content), [content]);

  useEffect(() => {
    if (!root) return;
    for (const target of embedTargets) {
      const resolved = resolveNotePath(target, notes);
      if (!resolved) continue;
      const cacheKey = `${root}\u0000${resolved}`;
      if (embedCache[cacheKey] || requested.current.has(cacheKey)) continue;
      requested.current.add(cacheKey);
      api
        .readNote(root, resolved)
        .then((loaded) => {
          if (!mounted.current) return;
          setEmbedCache((current) => ({
            ...current,
            [cacheKey]: { status: 'ready', content: loaded.content },
          }));
        })
        .catch(() => {
          if (!mounted.current) return;
          setEmbedCache((current) => ({
            ...current,
            [cacheKey]: { status: 'missing' },
          }));
        });
    }
  }, [root, embedTargets, notes, embedCache]);

  const rootEmbeds = useMemo(() => {
    const entries: Record<string, EmbedEntry> = {};
    const prefix = `${root ?? ''}\u0000`;
    for (const [key, value] of Object.entries(embedCache)) {
      if (key.startsWith(prefix)) entries[key.slice(prefix.length)] = value;
    }
    return entries;
  }, [embedCache, root]);

  const html = useMemo(
    () =>
      DOMPurify.sanitize(
        renderMarkdown(content, { notes, embeds: rootEmbeds, includeEmbeds: true }),
      ),
    [content, notes, rootEmbeds],
  );

  useEffect(() => {
    if (!heading) return;
    const container = containerRef.current;
    if (!container) return;

    const slug = slugify(heading);
    let target: HTMLElement | null = slug
      ? container.querySelector<HTMLElement>(`#${CSS.escape(slug)}`)
      : null;
    if (!target) {
      const wanted = heading.trim().toLowerCase();
      target =
        Array.from(container.querySelectorAll<HTMLElement>('h1, h2, h3, h4, h5, h6')).find(
          (item) => (item.textContent ?? '').trim().toLowerCase() === wanted,
        ) ?? null;
    }
    target?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }, [html, heading, path]);

  const handleClick = (event: React.MouseEvent<HTMLElement>) => {
    const element = event.target instanceof Element ? event.target : null;
    const anchor = element?.closest('a');
    if (!anchor) return;

    const notePath = anchor.getAttribute('data-note-path');
    if (notePath) {
      event.preventDefault();
      onOpenNote(notePath, anchor.getAttribute('data-heading'));
      return;
    }

    if (anchor.hasAttribute('data-note-target')) {
      event.preventDefault();
      return;
    }

    const href = anchor.getAttribute('href') ?? '';
    if (/^(https?:|mailto:)/i.test(href)) {
      event.preventDefault();
      void openUrl(href).catch((error) => onStatus?.(`Could not open link: ${message(error)}`));
    }
  };

  return (
    <article
      ref={containerRef}
      className="preview"
      onClick={handleClick}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}
