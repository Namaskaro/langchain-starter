import { randomUUID } from "node:crypto";
import { asc, desc, eq } from "drizzle-orm";
import { chats, messages, users } from "./schema";
import type {
  ChatMessage,
  ChatSession,
  OrderStatusRecord,
  ShortTermMemory,
} from "@/server/langchain/chatTypes";

interface EnsureSessionInput {
  chatId?: string | null;
  userId: string;
}

interface PersistTurnInput {
  chatId: string;
  userId: string;
  memory: ShortTermMemory;
  newMessages: ChatMessage[];
}

const FALLBACK_EMAIL = "guest@example.com";
const FALLBACK_NAME = "Guest";

const fallbackStore = new Map<string, ChatSession>();

let dbModulePromise: Promise<{ db: any } | null> | null = null;

async function getDb() {
  if (!dbModulePromise) {
    dbModulePromise = import("./index")
      .then((mod) => {
        if (!mod.db) return null;
        return { db: mod.db };
      })
      .catch((error) => {
        console.warn("[db] Fallback mode enabled", error);
        return null;
      });
  }

  const mod = await dbModulePromise;
  return mod?.db ?? null;
}

function ensureFallbackSession(chatId?: string | null): ChatSession {
  const id = chatId ?? randomUUID();
  const session = fallbackStore.get(id);

  if (session) {
    return {
      chatId: session.chatId,
      messages: [...session.messages],
      shortTermMemory: { ...session.shortTermMemory },
    };
  }

  const fresh: ChatSession = {
    chatId: id,
    messages: [],
    shortTermMemory: { pendingClarification: null },
  };

  fallbackStore.set(id, {
    chatId: id,
    messages: [...fresh.messages],
    shortTermMemory: { ...fresh.shortTermMemory },
  });

  return fresh;
}

function partsToContent(parts: unknown): string {
  if (Array.isArray(parts)) {
    const text = parts
      .map((entry) => {
        if (entry && typeof entry === "object" && "text" in entry) {
          const value = (entry as { text?: unknown }).text;
          return typeof value === "string" ? value : "";
        }
        return "";
      })
      .join("\n")
      .trim();
    if (text) {
      return text;
    }
  }

  if (typeof parts === "string") {
    return parts;
  }

  return "";
}

async function ensureUser(db: any, userId: string) {
  await db
    .insert(users)
    .values({
      id: userId,
      email: `${userId ?? "guest"}@${FALLBACK_EMAIL.split("@")[1]}`,
      name: FALLBACK_NAME,
    })
    .onConflictDoNothing();
}

export async function ensureChatSession({
  chatId,
  userId,
}: EnsureSessionInput): Promise<ChatSession> {
  const db = await getDb();

  if (!db) {
    return ensureFallbackSession(chatId);
  }

  const effectiveChatId = chatId ?? randomUUID();

  await ensureUser(db, userId);

  const [existingChat] = await db
    .select()
    .from(chats)
    .where(eq(chats.id, effectiveChatId));

  if (!existingChat) {
    await db
      .insert(chats)
      .values({
        id: effectiveChatId,
        userId,
        title: `Chat ${new Date().toISOString()}`,
        memory: {},
      })
      .onConflictDoNothing();
  }

  const [chatRow] = await db
    .select()
    .from(chats)
    .where(eq(chats.id, effectiveChatId));

  const history = await db
    .select({
      id: messages.id,
      role: messages.role,
      order: messages.order,
      parts: messages.parts,
    })
    .from(messages)
    .where(eq(messages.chatId, effectiveChatId))
    .orderBy(asc(messages.order));

  const messagesList: ChatMessage[] = history.map((entry) => ({
    id: entry.id,
    role: entry.role as ChatMessage["role"],
    content: partsToContent(entry.parts),
  }));

  const shortTermMemory: ShortTermMemory = {
    pendingClarification: null,
    ...(chatRow?.memory as ShortTermMemory | null | undefined),
  };

  const session: ChatSession = {
    chatId: effectiveChatId,
    messages: messagesList,
    shortTermMemory,
  };

  fallbackStore.set(effectiveChatId, {
    chatId: effectiveChatId,
    messages: [...messagesList],
    shortTermMemory: { ...shortTermMemory },
  });

  return session;
}

export async function persistTurn({
  chatId,
  userId,
  memory,
  newMessages,
}: PersistTurnInput): Promise<void> {
  const db = await getDb();

  if (!db) {
    const session = ensureFallbackSession(chatId);
    const updated: ChatSession = {
      chatId: session.chatId,
      messages: [...session.messages, ...newMessages],
      shortTermMemory: { ...memory },
    };
    fallbackStore.set(chatId, updated);
    return;
  }

  await ensureUser(db, userId);

  const [latest] = await db
    .select({ value: messages.order })
    .from(messages)
    .where(eq(messages.chatId, chatId))
    .orderBy(desc(messages.order))
    .limit(1);

  let nextOrder = (latest?.value ?? 0) + 1;

  if (newMessages.length > 0) {
    await db.insert(messages).values(
      newMessages.map((entry) => ({
        id: entry.id,
        chatId,
        role: entry.role,
        parts: [{ type: "text", text: entry.content }],
        order: nextOrder++,
      })),
    );
  }

  await db
    .update(chats)
    .set({
      updatedAt: new Date(),
      memory,
    })
    .where(eq(chats.id, chatId));

  const session = ensureFallbackSession(chatId);
  fallbackStore.set(chatId, {
    chatId,
    messages: [...session.messages, ...newMessages],
    shortTermMemory: { ...memory },
  });
}

const ORDER_FIXTURES: Record<string, OrderStatusRecord> = {
  "ORDER-1001": {
    orderId: "ORDER-1001",
    status: "В пути",
    eta: "2 дня",
    updatedAt: "Сегодня",
  },
  "GOODS-2045": {
    orderId: "GOODS-2045",
    status: "Готов к выдаче",
    eta: "Можно забрать завтра",
    updatedAt: "Вчера",
  },
  "ZX-7788": {
    orderId: "ZX-7788",
    status: "Оплачен",
    eta: "Отправка ожидается",
    updatedAt: "Час назад",
  },
};

export async function lookupOrder(orderId: string): Promise<OrderStatusRecord | null> {
  const normalized = orderId.trim().toUpperCase();

  if (!normalized) {
    return null;
  }

  const record = ORDER_FIXTURES[normalized];

  if (record) {
    return record;
  }

  return null;
}
