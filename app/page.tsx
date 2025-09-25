'use client';
import React, { useMemo, useRef, useState, useEffect } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Send, Bot, User, Loader2, Trash2 } from 'lucide-react';
import { motion } from 'framer-motion';

// Тип сообщения для нашего клиента
export type ChatMessage = {
  role: 'system' | 'user' | 'assistant';
  content: string;
};

// Небольшой помощник для автоскролла вниз
function useAutoScroll(dep: unknown) {
  const endRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [dep]);
  return endRef;
}

// Один пузырёк сообщения
function Bubble({ msg }: { msg: ChatMessage }) {
  const isUser = msg.role === 'user';
  const Icon = isUser ? User : Bot;
  const base = 'max-w-[85%] rounded-2xl px-4 py-2 text-sm shadow-sm whitespace-pre-wrap';
  const cls = isUser
    ? `${base} bg-primary text-primary-foreground ml-auto`
    : `${base} bg-muted text-foreground`;

  return (
    <motion.div
      className="flex items-start gap-3"
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ type: 'spring', stiffness: 320, damping: 28 }}>
      {!isUser && (
        <Avatar className="h-8 w-8">
          <AvatarFallback>
            <Bot className="h-4 w-4" />
          </AvatarFallback>
        </Avatar>
      )}

      <div className={cls}>{msg.content}</div>

      {isUser && (
        <Avatar className="h-8 w-8">
          <AvatarFallback>
            <User className="h-4 w-4" />
          </AvatarFallback>
        </Avatar>
      )}
    </motion.div>
  );
}

// Основной компонент чата
export default function GigaChatUI() {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const endRef = useAutoScroll(messages.length);

  // История без system для отображения
  const visibleMessages = useMemo(() => messages.filter((m) => m.role !== 'system'), [messages]);

  async function sendMessage() {
    const text = input.trim();
    if (!text || loading) return;

    const next = [...messages, { role: 'user' as const, content: text }];
    setMessages(next);
    setInput('');
    setLoading(true);

    try {
      const resp = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messages: next }),
      });

      if (!resp.ok) {
        const text = await resp.text();
        throw new Error(text || 'Request failed');
      }

      // Попытка поддержать стриминг текста, если бэкенд вернёт text/event-stream или text/plain
      const contentType = resp.headers.get('content-type') || '';
      if (contentType.includes('text/')) {
        return;
        // const reader = resp.body?.getReader();
        // const decoder = new TextDecoder();
        // let assistantText = '';
        // const assistantMsg: ChatMessage = { role: 'assistant', content: '' };
        // setMessages((prev) => [...prev, assistantMsg]);
        // if (reader) {
        //   while (true) {
        //     const { done, value } = await reader.read();
        //     if (done) break;
        //     assistantText += decoder.decode(value, { stream: true });
        //     // Обновляем последний assistant-месседж
        //     setMessages((prev) => {
        //       const copy = [...prev];
        //       const idx = copy.findIndex((m) => m === assistantMsg);
        //       if (idx !== -1) copy[idx] = { ...assistantMsg, content: assistantText };
        //       return copy;
        //     });
        //   }
        // }
      } else {
        // Обычный JSON ответ
        const data = await resp.json();
        const assistant = (data?.content as string) ?? '';
        setMessages((prev) => [...prev, { role: 'assistant', content: assistant }]);
      }
    } catch (e: any) {
      setMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          content: `Упс! Не удалось получить ответ: ${e?.message ?? e}`,
        },
      ]);
    } finally {
      setLoading(false);
    }
  }

  function clearChat() {
    setMessages([{ role: 'system', content: messages[0]?.content || '' }]);
  }

  return (
    <div className="mx-auto max-w-2xl p-4">
      <Card className="border-muted-foreground/10 shadow-sm">
        <CardHeader className="flex flex-row items-center justify-between">
          <CardTitle className="text-xl">GigaChat</CardTitle>
          <Button variant="ghost" size="icon" onClick={clearChat} title="Очистить">
            <Trash2 className="h-4 w-4" />
          </Button>
        </CardHeader>
        <CardContent className="space-y-4">
          <ScrollArea className="h-[480px] pr-3">
            <div className="flex flex-col gap-4">
              {visibleMessages.length === 0 && (
                <div className="text-muted-foreground text-sm">Начните диалог…</div>
              )}
              {visibleMessages.map((m, i) => (
                <Bubble key={i} msg={m} />
              ))}
              <div ref={endRef} />
            </div>
          </ScrollArea>

          <div className="flex gap-2">
            <Input
              placeholder="Введите сообщение…"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  sendMessage();
                }
              }}
              disabled={loading}
            />
            <Button onClick={sendMessage} disabled={loading || !input.trim()}>
              {loading ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Send className="h-4 w-4" />
              )}
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
