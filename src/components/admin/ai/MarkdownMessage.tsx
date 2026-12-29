import { Check, Copy } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  parseMarkdown,
  parseMarkdownInline,
  type MarkdownBlock,
  type MarkdownInline,
} from '@/lib/markdown';

function renderInline(nodes: MarkdownInline[], keyPrefix = 'i'): ReactNode[] {
  return nodes.map((node, index) => {
    const key = `${keyPrefix}-${index}`;
    switch (node.type) {
      case 'text':
        return node.value;
      case 'break':
        return <br key={key} />;
      case 'code':
        return (
          <code className="ai-md-inline-code" key={key}>
            {node.value}
          </code>
        );
      case 'strong':
        return <strong key={key}>{renderInline(node.children, `${key}-s`)}</strong>;
      case 'em':
        return <em key={key}>{renderInline(node.children, `${key}-e`)}</em>;
      case 'del':
        return <del key={key}>{renderInline(node.children, `${key}-d`)}</del>;
      case 'link': {
        const external = /^https?:/i.test(node.href);
        return (
          <a
            href={node.href}
            key={key}
            rel={external ? 'noreferrer noopener' : undefined}
            target={external ? '_blank' : undefined}
          >
            {renderInline(node.children, `${key}-l`)}
          </a>
        );
      }
      case 'image':
        return (
          <a
            className="ai-md-image-link"
            href={node.src}
            key={key}
            rel="noreferrer noopener"
            target="_blank"
          >
            <img alt={node.alt || '图片'} className="ai-md-image" loading="lazy" src={node.src} />
          </a>
        );
      default:
        return null;
    }
  });
}

function CodeBlock({ language, value }: { language: string; value: string }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
    },
    [],
  );

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      if (timer.current !== null) window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div className="ai-code-block">
      <div className="ai-code-head">
        <span>{language || 'text'}</span>
        <button
          aria-label={copied ? '已复制代码' : '复制代码'}
          className="ai-code-copy"
          onClick={() => void copy()}
          type="button"
        >
          {copied ? <Check aria-hidden="true" size={13} /> : <Copy aria-hidden="true" size={13} />}
          {copied ? '已复制' : '复制'}
        </button>
      </div>
      <pre>
        <code>{value}</code>
      </pre>
    </div>
  );
}

function Block({ block }: { block: MarkdownBlock }) {
  switch (block.type) {
    case 'heading': {
      const level = Math.min(Math.max(block.level, 1), 4);
      if (level === 1) return <h1>{renderInline(parseMarkdownInline(block.text))}</h1>;
      if (level === 2) return <h2>{renderInline(parseMarkdownInline(block.text))}</h2>;
      if (level === 3) return <h3>{renderInline(parseMarkdownInline(block.text))}</h3>;
      return <h4>{renderInline(parseMarkdownInline(block.text))}</h4>;
    }
    case 'paragraph':
      return <p>{renderInline(parseMarkdownInline(block.text))}</p>;
    case 'code':
      return <CodeBlock language={block.language} value={block.value} />;
    case 'hr':
      return <hr />;
    case 'quote':
      return (
        <blockquote>
          {block.blocks.map((child, index) => (
            <Block block={child} key={`quote-${index}`} />
          ))}
        </blockquote>
      );
    case 'list': {
      const items = block.items.map((item, index) => (
        <li key={`item-${index}`}>{renderInline(parseMarkdownInline(item), `item-${index}`)}</li>
      ));
      return block.ordered ? (
        <ol start={block.start}>{items}</ol>
      ) : (
        <ul>{items}</ul>
      );
    }
    case 'table':
      return (
        <div className="ai-md-table-wrap">
          <table>
            <thead>
              <tr>
                {block.headers.map((header, index) => (
                  <th key={`th-${index}`}>{renderInline(parseMarkdownInline(header))}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {block.rows.map((row, rowIndex) => (
                <tr key={`tr-${rowIndex}`}>
                  {block.headers.map((_, cellIndex) => (
                    <td key={`td-${cellIndex}`}>
                      {renderInline(parseMarkdownInline(row[cellIndex] ?? ''))}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    default:
      return null;
  }
}

export default function MarkdownMessage({ content }: { content: string }) {
  const blocks = parseMarkdown(content);
  return (
    <div className="ai-markdown">
      {blocks.map((block, index) => (
        <Block block={block} key={`block-${index}`} />
      ))}
    </div>
  );
}
