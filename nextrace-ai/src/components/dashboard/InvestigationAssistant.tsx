import { useState, useRef, useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { Send, Bot, User } from 'lucide-react';
import { AnimateIcon } from '@animate-ui/react/icons';
import { AutoHeight } from '@animate-ui/react/primitives/effects/auto-height';
import { Cancel01 } from '@/components/animate-ui/icons/hugeicons/cancel-01';
import { Message01 } from '@/components/animate-ui/icons/hugeicons/message-01';
import { Sparkles } from '@/components/animate-ui/icons/hugeicons/sparkles';
import { apiService, type AssistantArea, type AssistantStatus } from '@/services/api';
import { buildAssistantFacts, chipsFor, offlineSummary, pageOf } from '@/lib/assistantContext';
import { useAppStore } from '@/store/appStore';
import { useAlertStore } from '@/store/alertStore';
import { useAssistantFocus } from '@/store/assistantFocusStore';

interface Message {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  /** Data area and page of the turn, so the server can keep live and forensic history apart. */
  area?: AssistantArea;
  page?: string;
  /** Written by this panel (intro, errors), not part of the conversation with the model. */
  local?: boolean;
  /** Written by the server itself (from app data, fixed help or a role refusal), not by the model. */
  computed?: boolean;
}

/** Model status as last seen; 'unreachable' when the status request itself failed. */
type ModelStatus = AssistantStatus | 'unreachable' | null;

/** Why there is no model answer, in words. */
function failureText(error: Error, status: AssistantStatus | null): string {
  if (/→ 429/.test(error.message)) return 'The model is busy, or too many questions were asked in the last minute. Wait a moment and ask again.';
  if (/→ 503/.test(error.message)) return `The local model is not available${status?.reason ? ` (${status.reason})` : ''}.`;
  if (/→ \d{3}/.test(error.message)) return 'The server could not process this question, so there is no model answer.';
  return 'The NEXTRACE backend cannot be reached, so the local model is not available.';
}

export function InvestigationAssistant() {
  const [isOpen, setIsOpen] = useState(false);
  const [messages, setMessages] = useState<Message[]>([
    {
      id: 'intro',
      role: 'assistant',
      local: true,
      text: "Hello there! How can I help you?",
    },
  ]);
  const [inputValue, setInputValue] = useState('');
  const [isTyping, setIsTyping] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const [llm, setLlm] = useState<ModelStatus>(null);
  const status = typeof llm === 'object' ? llm : null;
  const location = useLocation();
  const nextId = useRef(0);
  const role = useAppStore(s => (s.userRole === 'admin' ? 'admin' : 'soc'));
  // Re-render when the open item changes, so the quick questions follow it.
  useAssistantFocus();
  const drawerOpen = useAlertStore(s => s.alerts.some(a => a.id === s.selectedAlertId)) && pageOf(location.pathname) === 'Alerts';
  const chips = isOpen ? chipsFor(role, location) : [];
  // Above the alert drawer and its backdrop (z-index 1101), and beside the 440px drawer while it is open, so an
  // alert can be asked about; a click on the chat never reaches the backdrop.
  const right = drawerOpen ? 'max(24px, min(464px, calc(100vw - 404px)))' : 24;

  // The status only drives the badge; questions are always sent and the server says if it cannot answer.
  useEffect(() => {
    if (!isOpen) return;
    apiService.assistantStatus().then(setLlm).catch(() => setLlm('unreachable'));
  }, [isOpen]);

  // Stick to the newest message. The list's height animates, so follow every size change, and scroll only
  // this box (scrollIntoView would also shift the clipped auto-height wrapper).
  useEffect(() => {
    const box = scrollRef.current;
    const content = contentRef.current;
    if (!box || !content) return;
    const ro = new ResizeObserver(() => { box.scrollTop = box.scrollHeight; });
    ro.observe(content);
    return () => ro.disconnect();
  }, []);

  const ask = async (raw: string) => {
    const question = raw.trim().slice(0, 600);
    if (!question || isTyping) return;   // one question at a time
    const page = pageOf(location.pathname);
    const history = messages.filter(m => !m.local).slice(-6)
      .map(m => ({ role: m.role, text: m.text.slice(0, 3000), area: m.area ?? null, page: m.page ?? null }));
    const askedId = `q${++nextId.current}`;
    setMessages(prev => [...prev, { id: askedId, role: 'user', text: question, page }]);
    setIsTyping(true);

    let facts: Awaited<ReturnType<typeof buildAssistantFacts>> | null = null;
    try {
      facts = await buildAssistantFacts(question, location, history);
      const { answer, area, model } = await apiService.assistantChat({ question, history, facts });
      setMessages(prev => [
        ...prev.map(m => (m.id === askedId ? { ...m, area } : m)),
        { id: `a${++nextId.current}`, role: 'assistant', text: answer, area, page, computed: model === 'computed' || model === 'role-policy' },
      ]);
    } catch (e) {
      const seen = await apiService.assistantStatus().catch(() => null);
      setLlm(seen ?? 'unreachable');
      const busy = /→ 429/.test((e as Error).message);
      const summary = !busy && facts ? `\n\nFrom this page's own data:\n${offlineSummary(facts)}` : '';
      setMessages(prev => [
        ...prev.map(m => (m.id === askedId ? { ...m, local: true } : m)),
        {
          id: `a${++nextId.current}`, role: 'assistant', local: true,
          text: facts ? failureText(e as Error, seen) + summary : 'The data of this page could not be read, so the question was not sent.',
        },
      ]);
    } finally {
      setIsTyping(false);
    }
  };

  const handleSend = () => {
    if (!inputValue.trim() || isTyping) return;
    setInputValue('');
    void ask(inputValue);
  };

  return (
    <>
      {/* Floating Button */}
      {!isOpen && (
        <AnimateIcon animateOnHover asChild>
          <button
            onClick={() => setIsOpen(true)}
            aria-label="Open the Investigation Assistant"
            style={{
              position: 'fixed',
              bottom: 24,
              right,
              width: 56,
              height: 56,
              borderRadius: '50%',
              background: 'var(--primary)',
              color: 'white',
              border: 'none',
              boxShadow: '0 4px 12px rgba(99,102,241,0.4)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer',
              zIndex: 1150,
              transition: 'transform 0.2s',
            }}
            onMouseEnter={(e) => (e.currentTarget.style.transform = 'scale(1.05)')}
            onMouseLeave={(e) => (e.currentTarget.style.transform = 'scale(1)')}
          >
            <Message01 size={24} aria-hidden="true" />
          </button>
        </AnimateIcon>
      )}

      {/* Chat Window */}
      <div
        style={{
          position: 'fixed',
          bottom: 24,
          right,
          width: 380,
          background: 'var(--bg-card)',
          borderRadius: 'var(--radius-lg)',
          border: '1px solid var(--border-default)',
          boxShadow: '0 8px 32px rgba(0,0,0,0.6)',
          overflow: 'hidden',
          display: isOpen ? 'flex' : 'none',
          flexDirection: 'column',
          maxHeight: 'min(500px, calc(100vh - 48px))',
          zIndex: 1150,
          animation: 'slideInRight 0.3s ease',
        }}
      >
      {/* Header */}
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          padding: '16px 20px',
          borderBottom: '1px solid var(--border-subtle)',
          flexShrink: 0,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <AnimateIcon animateOnHover asChild>
            <div
              style={{
                width: 36,
                height: 36,
                borderRadius: 10,
                background: 'linear-gradient(135deg, var(--primary), var(--secondary))',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Sparkles size={16} color="white" aria-hidden="true" />
            </div>
          </AnimateIcon>
          <div>
            <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--text-primary)' }}>Investigation Assistant</div>
            {/* Ask questions about alerts, entities, or predictions. */}
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span
            style={{
              fontSize: 9,
              fontWeight: 700,
              letterSpacing: '0.5px',
              color: 'var(--color-warning)',
              background: 'rgba(245,158,11,0.1)',
              border: '1px solid rgba(245,158,11,0.3)',
              borderRadius: 999,
              padding: '2px 8px',
            }}
            title={status?.enabled ? `Answers from the local model ${status.model} (Ollama)`
              : llm === 'unreachable' ? 'The NEXTRACE backend cannot be reached' : status?.reason ?? 'Model status not known yet'}
          >
            {llm === null ? 'CHECKING' : status?.enabled ? 'LOCAL AI' : 'MODEL OFF'}
          </span>
          <AnimateIcon animateOnHover asChild>
            <button
              onClick={() => setIsOpen(false)}
              aria-label="Close the Investigation Assistant"
              style={{
                background: 'none',
                border: 'none',
                cursor: 'pointer',
                color: 'var(--text-muted)',
                display: 'flex',
              }}
            >
              <Cancel01 size={18} aria-hidden="true" />
            </button>
          </AnimateIcon>
        </div>
      </div>

      {/* Messages */}
      <div ref={scrollRef} style={{ flex: '0 1 auto', minHeight: 0, overflowY: 'auto', padding: '16px' }}>
        <div ref={contentRef}>
          <AutoHeight style={{ overflow: 'clip' }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12, minHeight: 160 }}>
            {messages.map((msg) => (
              <div
                key={msg.id}
                className="animate-fade-in-up"
                style={{
                  display: 'flex',
                  gap: 10,
                  flexDirection: msg.role === 'user' ? 'row-reverse' : 'row',
                }}
              >
                <div
                  style={{
                    width: 28,
                    height: 28,
                    borderRadius: 8,
                    background: msg.role === 'assistant'
                      ? 'linear-gradient(135deg, var(--primary), var(--secondary))'
                      : 'var(--bg-input)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    flexShrink: 0,
                  }}
                >
                  {msg.role === 'assistant'
                    ? <Bot size={14} color="white" />
                    : <User size={14} color="var(--text-secondary)" />
                  }
                </div>
                <div
                  style={{
                    maxWidth: '80%',
                    padding: '10px 14px',
                    borderRadius: msg.role === 'user' ? '12px 12px 4px 12px' : '12px 12px 12px 4px',
                    background: msg.role === 'user' ? 'var(--primary)' : 'var(--bg-input)',
                    color: msg.role === 'user' ? 'white' : 'var(--text-primary)',
                    fontSize: 12,
                    lineHeight: 1.6,
                    whiteSpace: 'pre-line',
                  }}
                >
                  {msg.text}
                  {msg.computed && (
                    <div style={{ marginTop: 6, fontSize: 10, color: 'var(--text-muted)' }}>Built-in answer, not written by the model</div>
                  )}
                </div>
              </div>
            ))}

            {isTyping && (
              <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
                <div
                  style={{
                    width: 28,
                    height: 28,
                    borderRadius: 8,
                    background: 'linear-gradient(135deg, var(--primary), var(--secondary))',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <Bot size={14} color="white" />
                </div>
                <div
                  style={{
                    padding: '10px 16px',
                    background: 'var(--bg-input)',
                    borderRadius: '12px 12px 12px 4px',
                    display: 'flex',
                    gap: 4,
                    alignItems: 'center',
                  }}
                >
                  {[0, 1, 2].map((i) => (
                    <div
                      key={i}
                      style={{
                        width: 6,
                        height: 6,
                        borderRadius: '50%',
                        background: 'var(--primary)',
                        animation: `pulse-dot 1.2s ${i * 0.2}s infinite`,
                      }}
                    />
                  ))}
                </div>
              </div>
            )}
            </div>
          </AutoHeight>
        </div>
      </div>

      {/* Quick Questions */}
      <div
        style={{
          padding: '10px 14px',
          borderTop: '1px solid var(--border-subtle)',
          flexShrink: 0,
        }}
      >
        <AutoHeight style={{ overflow: 'clip', overflowClipMargin: 4 }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {chips.map((q) => (
              <button
                key={q}
                onClick={() => void ask(q)}
                disabled={isTyping}
                style={{
                  fontSize: 10,
                  fontWeight: 600,
                  padding: '4px 10px',
                  borderRadius: 999,
                  border: '1px solid var(--primary)',
                  background: 'var(--primary-light)',
                  color: 'var(--primary)',
                  cursor: 'pointer',
                  transition: 'all var(--transition-fast)',
                }}
                onMouseEnter={(e) => { e.currentTarget.style.background = 'var(--primary)'; e.currentTarget.style.color = 'white'; }}
                onMouseLeave={(e) => { e.currentTarget.style.background = 'var(--primary-light)'; e.currentTarget.style.color = 'var(--primary)'; }}
              >
                {q}
              </button>
            ))}
          </div>
        </AutoHeight>
      </div>

      {/* Input */}
      <div
        style={{
          padding: '12px 16px',
          borderTop: '1px solid var(--border-subtle)',
          display: 'flex',
          gap: 8,
          flexShrink: 0,
        }}
      >
        <input
          value={inputValue}
          onChange={(e) => setInputValue(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && handleSend()}
          placeholder="Type your question..."
          style={{
            flex: 1,
            padding: '9px 14px',
            borderRadius: 10,
            border: '1px solid var(--border-default)',
            background: 'var(--bg-input)',
            fontSize: 13,
            color: 'var(--text-primary)',
            outline: 'none',
            fontFamily: 'var(--font-sans)',
            transition: 'border-color var(--transition-fast)',
          }}
          onFocus={(e) => { e.target.style.borderColor = 'var(--primary)'; e.target.style.boxShadow = '0 0 0 3px var(--primary-glow)'; }}
          onBlur={(e) => { e.target.style.borderColor = 'var(--border-default)'; e.target.style.boxShadow = 'none'; }}
        />
        <button
          onClick={handleSend}
          style={{
            width: 40,
            height: 40,
            borderRadius: 10,
            border: 'none',
            background: 'var(--primary)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            cursor: 'pointer',
            transition: 'all var(--transition-fast)',
            flexShrink: 0,
          }}
          onMouseEnter={(e) => { e.currentTarget.style.background = 'var(--primary-hover)'; e.currentTarget.style.transform = 'scale(1.05)'; }}
          onMouseLeave={(e) => { e.currentTarget.style.background = 'var(--primary)'; e.currentTarget.style.transform = 'scale(1)'; }}
        >
          <Send size={15} color="white" />
        </button>
      </div>
    </div>
    </>
  );
}
