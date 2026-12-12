import { useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

/**
 * Renders assistant Markdown safely. react-markdown does not execute raw HTML by
 * default, which mitigates XSS from model/document output (§21). Code blocks get
 * a language label and a copy button (§5, §10).
 */
export default function Markdown({ children }) {
  return (
    <div className="prose-chat max-w-none break-words">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          a: ({ node, ...props }) => <a {...props} target="_blank" rel="noreferrer noopener" />,
          // react-markdown 9 no longer tells `code` whether it is inline. What
          // marks a code block is the <pre> around it, so the block (label +
          // copy button) is built from `pre`, and a `code` that reaches the
          // override below is always a word or two inside a sentence.
          pre({ node, children }) {
            const { lang, text } = readCodeBlock(node, children);
            return <CodeBlock lang={lang}>{text}</CodeBlock>;
          },
          code({ node, className, children: code, ...props }) {
            return (
              <code className={className} {...props}>
                {code}
              </code>
            );
          },
        }}
      >
        {children}
      </ReactMarkdown>
    </div>
  );
}

/** All text inside a syntax-tree node, in order. */
function textOf(node) {
  if (!node) return '';
  if (node.type === 'text') return node.value || '';
  return (node.children || []).map(textOf).join('');
}

/**
 * Language and source of a fenced code block, read from the `<pre>` node of the
 * parsed Markdown. Falls back to the rendered children if the node is missing.
 */
function readCodeBlock(node, children) {
  const codeNode = node?.children?.find((c) => c.type === 'element' && c.tagName === 'code');
  const classes = [].concat(codeNode?.properties?.className || []).join(' ');
  const lang = /language-(\w+)/.exec(classes)?.[1] || 'text';
  const raw = node ? textOf(codeNode || node) : String(children ?? '');
  return { lang, text: raw.replace(/\n$/, '') };
}

function CodeBlock({ lang, children }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    await navigator.clipboard.writeText(children);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  return (
    <div className="relative my-3">
      <div className="code-block-bar flex items-center justify-between rounded-t-lg bg-slate-800 px-3 py-1.5 text-xs text-slate-300">
        <span>{lang}</span>
        <button type="button" onClick={copy} className="hover:text-white">
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <pre className="!my-0 !rounded-t-none">
        <code>{children}</code>
      </pre>
    </div>
  );
}
