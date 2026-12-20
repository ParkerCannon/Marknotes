import DOMPurify from 'dompurify';
import { marked } from 'marked';

interface PreviewProps {
  content: string;
}

marked.setOptions({ gfm: true, breaks: false });

export default function Preview({ content }: PreviewProps) {
  const html = DOMPurify.sanitize(marked.parse(content, { async: false }) as string);
  return <article className="preview" dangerouslySetInnerHTML={{ __html: html }} />;
}
