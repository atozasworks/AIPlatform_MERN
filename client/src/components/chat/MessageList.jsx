import { useEffect, useRef, useState } from 'react';
import { useChat } from '../../store/chat.js';
import MessageBubble from './MessageBubble.jsx';

export default function MessageList() {
  const messages = useChat((s) => s.messages);
  const focusMessageId = useChat((s) => s.focusMessageId);
  const clearFocusMessage = useChat((s) => s.clearFocusMessage);
  const [flashId, setFlashId] = useState(null);
  const bottomRef = useRef(null);
  const containerRef = useRef(null);
  const stickToBottom = useRef(true);

  // Only auto-scroll when the user is already near the bottom, so we never
  // yank the viewport while they scroll up to read (§5 no scroll jumping).
  const onScroll = () => {
    const el = containerRef.current;
    if (!el) return;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    stickToBottom.current = distance < 120;
  };

  useEffect(() => {
    if (stickToBottom.current) bottomRef.current?.scrollIntoView({ block: 'end' });
  }, [messages]);

  // A chat opened from search: bring the matching message into view and mark
  // it for a moment. Runs after the scroll-to-bottom above, so it wins.
  useEffect(() => {
    if (!focusMessageId) return;
    const el = [...(containerRef.current?.querySelectorAll('[data-message-id]') || [])].find(
      (node) => node.dataset.messageId === focusMessageId,
    );
    if (!el) return; // its chat is still loading; this runs again when it arrives
    stickToBottom.current = false;
    el.scrollIntoView({ block: 'center' });
    setFlashId(focusMessageId);
    clearFocusMessage();
  }, [focusMessageId, messages, clearFocusMessage]);

  useEffect(() => {
    if (!flashId) return undefined;
    const timer = setTimeout(() => setFlashId(null), 2500);
    return () => clearTimeout(timer);
  }, [flashId]);

  return (
    <div ref={containerRef} onScroll={onScroll} className="flex-1 overflow-y-auto">
      <div className="mx-auto max-w-3xl space-y-6 px-4 py-6">
        {messages.map((m) => (
          <div
            key={m.id}
            data-message-id={m.id}
            className={`rounded-2xl transition-shadow duration-300 ${
              flashId === m.id ? 'ring-2 ring-amber-400 ring-offset-8 ring-offset-transparent' : ''
            }`}
          >
            <MessageBubble message={m} />
          </div>
        ))}
        <div ref={bottomRef} />
      </div>
    </div>
  );
}
