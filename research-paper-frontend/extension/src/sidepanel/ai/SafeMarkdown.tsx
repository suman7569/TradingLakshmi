import type { ReactNode } from 'react';

const INLINE_PATTERN = /(\*\*[^*]+\*\*|`[^`]+`|\*[^*]+\*|\[[^\]]+\]\(https?:\/\/[^)\s]+\))/g;

function inlineMarkdown(text: string): ReactNode[] {
  return text.split(INLINE_PATTERN).map((part, index) => {
    const key = String(index);
    if (part.startsWith('**') && part.endsWith('**'))
      return <strong key={key}>{part.slice(2, -2)}</strong>;
    if (part.startsWith('`') && part.endsWith('`'))
      return <code key={key}>{part.slice(1, -1)}</code>;
    if (part.startsWith('*') && part.endsWith('*')) return <em key={key}>{part.slice(1, -1)}</em>;
    return <span key={key}>{part}</span>;
  });
}

export function SafeMarkdown({ text }: { text: string }): React.JSX.Element {
  const blocks = text.replace(/\r\n?/g, '\n').split(/\n{2,}/);
  return (
    <div className="safe-markdown">
      {blocks.map((block, blockIndex) => {
        const lines = block.split('\n');
        const heading = /^#{1,3}\s+(.+)$/.exec(lines[0] ?? '');
        if (heading !== null)
          return <h4 key={String(blockIndex)}>{inlineMarkdown(heading[1] ?? '')}</h4>;
        if (lines.every((line) => /^[-*]\s+/.test(line))) {
          return (
            <ul key={String(blockIndex)}>
              {lines.map((line, lineIndex) => (
                <li key={String(lineIndex)}>{inlineMarkdown(line.replace(/^[-*]\s+/, ''))}</li>
              ))}
            </ul>
          );
        }
        return (
          <p key={String(blockIndex)}>
            {lines.map((line, lineIndex) => (
              <span key={String(lineIndex)}>
                {lineIndex > 0 ? <br /> : null}
                {inlineMarkdown(line)}
              </span>
            ))}
          </p>
        );
      })}
    </div>
  );
}
