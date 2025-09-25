import { NextResponse } from 'next/server';
import { ChatOpenAI } from '@langchain/openai';
import { tool } from '@langchain/core/tools';
import { AIMessage, BaseMessage, HumanMessage, SystemMessage } from '@langchain/core/messages';
import { Annotation, StateGraph, START, END } from '@langchain/langgraph';
import z from 'zod';
import { products } from '@/server/db/schema';
import { db } from '@/server/db';
import { desc, inArray, sql } from 'drizzle-orm';
import { retriever } from '@/server/langchain/retriever';

export const runtime = 'nodejs';

type ChatRole = 'system' | 'user' | 'assistant';
type IntentLabel = 'track_order' | 'product_search' | 'faq' | 'general' | 'unknown';
type ClarificationKey = 'order_id' | 'product_details' | 'faq_topic';

interface OrderRecord {
  id: string;
  status: string;
  eta: string;
  carrier: string;
  lastUpdate: string;
  items: string[];
  note?: string;
}

interface ProductRecord {
  id: string;
  title: string;
  brand: string;
  link: string;
}

interface FaqRecord {
  topic: string;
  keywords: string[];
  answer: string;
  nextStep?: string;
}

interface ShortTermMemory {
  recentIntent?: IntentLabel;
  pendingClarification?: ClarificationKey | null;
  orderId?: string | null;
  productQuery?: { title?: string | null; brand?: string | null } | null;
  faqQuestion?: string | null;
  askedClarificationCount: number;
  missingInformation?: ClarificationKey[];
  verificationNeeded?: boolean;
  lastToolUsed?: 'find_order' | 'find_product' | 'answer_faq' | null;
}

interface ToolResult {
  name: 'find_order' | 'find_product' | 'answer_faq';
  success: boolean;
  payload: unknown;
  message: string;
}

interface ClientChatMessage {
  role: ChatRole;
  content: string;
}

interface OrderToolPayload {
  status: 'found' | 'not_found';
  orderId: string;
  order?: OrderRecord;
  note?: string;
}

interface ProductToolPayload {
  status: 'found' | 'not_found';
  query: { title: string; brand: string | null };
  items: ProductRecord[];
}

interface FaqToolPayload {
  status: 'found' | 'not_found';
  topic?: string;
  answer?: string;
  nextStep?: string;
  originalQuestion: string;
}

const ORDER_ID_PROMPT = 'Пожалуйста, укажите номер заказа, чтобы я проверила статус.';
const ORDER_ID_BLOCKED_RESPONSE = 'Без номера заказа я не смогу ответить на ваш вопрос. Извините, я только учусь.';
const PRODUCT_DETAILS_PROMPT = 'Расскажите, какой товар ищете (название или бренд), и я подберу варианты.';
const UNSUPPORTED_INTENT_RESPONSE =
  'Я могу помочь отследить заказ, подобрать товар или ответить на частые вопросы магазина. Попробуйте сформулировать запрос в одном из этих направлений.';
const GENERAL_INTENT_RESPONSE =
  'Спасибо за сообщение! Если нужна помощь с заказом, подбором товара или FAQ — напишите, и я помогу.';
const NO_DATA_APOLOGY = 'Извините, я только учусь';
const MAX_PRODUCT_RESULTS = 3;

const ORDER_DATA: OrderRecord[] = [
  {
    id: 'ORDER-10452',
    status: 'Передан курьеру',
    eta: '28 сентября',
    carrier: 'СДЭК',
    lastUpdate: '24 сентября 10:35',
    items: ['Кроссовки AirFlex', 'Носки Performance'],
    note: 'Посылка уже в вашем городе.',
  },
  {
    id: 'ORDER-20977',
    status: 'Комплектуется на складе',
    eta: '02 октября',
    carrier: 'Фулфиллмент-центр',
    lastUpdate: '23 сентября 18:10',
    items: ['Рюкзак TrailPro', 'Флис Explorer'],
  },
  {
    id: 'ORDER-30018',
    status: 'Доставлен',
    eta: '21 сентября',
    carrier: 'Boxberry',
    lastUpdate: '21 сентября 14:22',
    items: ['Смарт-часы Pulse X'],
    note: 'Заказ доставлен и ожидает вас в пункте выдачи.',
  },
];

const PRODUCT_CATALOG: ProductRecord[] = [
  {
    title: 'AirFlex Runner',
    brand: 'NovaSport',
    price: '8 990 RUB',
    stock: 'in_stock',
    description: 'Лёгкие кроссовки для ежедневных тренировок с амортизацией AirFlex.',
    url: 'https://shop.example/products/airflex-runner',
  },
  {
    title: 'TrailPro Backpack 28L',
    brand: 'MountainFox',
    price: '12 490 RUB',
    stock: 'in_stock',
    description: 'Комфортный рюкзак для городских и горных походов.',
    url: 'https://shop.example/products/trailpro-28',
  },
  {
    title: 'Pulse X Smartwatch',
    brand: 'PulseTech',
    price: '15 990 RUB',
    stock: 'preorder',
    description: 'Умные часы с мониторингом сердечного ритма и NFC-оплатой.',
    url: 'https://shop.example/products/pulse-x',
  },
  {
    title: 'WaveSound Earbuds',
    brand: 'NovaSport',
    price: '6 490 RUB',
    stock: 'out_of_stock',
    description: 'Беспроводные наушники с шумоподавлением.',
    url: 'https://shop.example/products/wavesound-earbuds',
  },
];

const FAQ_DATA: FaqRecord[] = [
  {
    topic: 'delivery_times',
    keywords: ['сколько', 'доставка', 'идет', 'срок доставки', 'когда привезут', 'delivery time'],
    answer: 'Стандартная доставка по России занимает 3–5 рабочих дней, экспресс — 1–2 дня.',
    nextStep: 'Если заказ уже оформлен, назовите номер, и я проверю статус.',
  },
  {
    topic: 'returns',
    keywords: ['возврат', 'обмен', 'вернуть', 'return'],
    answer: 'Вы можете оформить возврат в течение 30 дней после получения; товар должен быть с ярлыками.',
    nextStep: 'Заполните форму на странице возврата или обратитесь в нашу службу поддержки.',
  },
  {
    topic: 'payment_methods',
    keywords: ['оплата', 'способы оплаты', 'как заплатить', 'payment'],
    answer: 'Мы принимаем оплату картами Visa, Mastercard, «Мир», а также QR-оплату и рассрочку.',
  },
];

const llm = new ChatOpenAI({
  modelName: 'gpt-4o-mini',
  temperature: 0,
});

const ClarificationEnum = z.enum(['order_id', 'product_details', 'faq_topic']);

const intentSchema = z.object({
  intent: z.enum(['track_order', 'product_search', 'faq', 'general', 'unknown']),
  orderId: z.string().optional().nullable(),
  productTitle: z.string().optional().nullable(),
  productBrand: z.string().optional().nullable(),
  faqQuestion: z.string().optional().nullable(),
  missingInformation: z.array(ClarificationEnum).optional().default([]),
});

const intentClassifier = llm.withStructuredOutput(intentSchema, {
  name: 'classify_intent',
});

const findOrderTool = tool(
  async ({ orderId }: { orderId: string }) => {
    const normalized = normalizeOrderId(orderId);
    if (!normalized) {
      return {
        status: 'not_found',
        orderId: orderId.trim().toUpperCase(),
        note: 'invalid_order_id',
      } satisfies OrderToolPayload;
    }
    const order = ORDER_DATA.find((entry) => entry.id === normalized);
    if (!order) {
      return {
        status: 'not_found',
        orderId: normalized,
        note: 'order_not_found',
      } satisfies OrderToolPayload;
    }
    return {
      status: 'found',
      orderId: normalized,
      order,
      note: order.note,
    } satisfies OrderToolPayload;
  },
  {
    name: 'find_order',
    description: 'Ищет информацию о заказе по его номеру: статус, сроки, последнее обновление.',
    schema: z.object({ orderId: z.string() }),
  },
);

// const findProductTool = tool(
//   async ({ title, brand }: { title: string; brand?: string }) => {
//     const titleQuery = (title ?? '').trim().toLowerCase();
//     const brandQuery = (brand ?? '').trim().toLowerCase();

//     const hasTitle = titleQuery.length > 0;
//     const hasBrand = brandQuery.length > 0;

//     const matches = PRODUCT_CATALOG.filter((product) => {
//       const titleHit = hasTitle && product.title.toLowerCase().includes(titleQuery);
//       const brandHit = hasBrand && product.brand.toLowerCase().includes(brandQuery);

//       if (hasTitle && hasBrand) return titleHit && brandHit; // оба заданы → И
//       if (hasTitle) return titleHit; // только название
//       if (hasBrand) return brandHit; // только бренд
//       return false; // ничего не задано → нет совпадений
//     });

//     const items = matches.slice(0, MAX_PRODUCT_RESULTS);

//     if (!items.length) {
//       return {
//         status: 'not_found',
//         query: { title, brand: hasBrand ? brand! : null },
//         items: [],
//       } satisfies ProductToolPayload;
//     }

//     return {
//       status: 'found',
//       query: { title, brand: hasBrand ? brand! : null },
//       items,
//     } satisfies ProductToolPayload;
//   },
//   {
//     name: 'find_product',
//     description: 'Подбирает товары из каталога по названию и бренду.',
//     schema: z.object({ title: z.string(), brand: z.string().optional() }),
//   },
// );

// const findProductTool = tool(
//   async ({ title, brand }: { title: string; brand?: string }) => {
//     const titleQuery = (title ?? '').trim();
//     const brandQuery = (brand ?? '').trim();

//     if (!titleQuery && !brandQuery) {
//       return {
//         status: 'not_found',
//         query: { title: '', brand: null },
//         items: [],
//       } satisfies ProductToolPayload;
//     }

//     const queryText = [titleQuery, brandQuery].filter(Boolean).join(' ');

//     try {
//       // эмбеддинг запроса
//       const queryVector = await embeddings.embedQuery(queryText);

//       // builder-стиль: join documents -> products, сортировка по косинусу и по цене по убыванию
//       const rows = await db
//         .select({
//           id: products.id,
//           title: products.title,
//           brand: products.brand,
//           price: products.price,
//           inStock: products.inStock,
//           subcategory: products.subcategory,
//         })
//         .from(products)
//         .innerJoin(
//           products,
//           // если product_id хранится иначе — подправь приведение
//           sql`${products.id}::text = ${products.metadata}->>'product_id'`,
//         )
//         .orderBy(
//           // чем меньше distance, тем ближе (pgvector: <=> — cosine distance)
//           sql`(${products.embeddings} <=> ${sql.param(queryVector)}::vector) ASC`,
//           desc(products.price),
//         )
//         .limit(MAX_PRODUCT_RESULTS);

//       if (!rows.length) {
//         return {
//           status: 'not_found',
//           query: { title: titleQuery, brand: brandQuery || null },
//           items: [],
//         } satisfies ProductToolPayload;
//       }

//       const items: ProductRecord[] = rows.map((product) => ({
//         title: product.title,
//         brand: product.brand,
//         price: product.price,
//         inStock: product.inStock,
//         description: product.description,
//       }));

//       return {
//         status: 'found',
//         query: { title: titleQuery, brand: brandQuery || null },
//         items,
//       } satisfies ProductToolPayload;
//     } catch (e) {
//       console.error('vector query failed', e);
//       return {
//         status: 'not_found',
//         query: { title: titleQuery, brand: brandQuery || null },
//         items: [],
//       } satisfies ProductToolPayload;
//     }
//   },
//   {
//     name: 'find_product',
//     description: 'Ищет товары по косинусной близости эмбеддингов и сортирует по цене по убыванию.',
//     schema: z.object({ title: z.string(), brand: z.string().optional() }),
//   },
// );

// const findProductTool = tool(
//   async ({ title, brand }: { title: string; brand?: string }) => {
//     const titleQuery = (title ?? '').trim();
//     const brandQuery = (brand ?? '').trim();

//     if (!titleQuery && !brandQuery) {
//       return { status: 'not_found', query: { title: '', brand: null }, items: [] } satisfies ProductToolPayload;
//     }

//     const queryText = [titleQuery, brandQuery].filter(Boolean).join(' ');

//     // 1) Retriever делает embedding + поиск сам
//     let docs;
//     try {
//       docs = await retriever.invoke(queryText);
//     } catch (e) {
//       console.error('retriever failed', e);
//       return {
//         status: 'not_found',
//         query: { title: titleQuery, brand: brandQuery || null },
//         items: [],
//       } satisfies ProductToolPayload;
//     }

//     // 2) Берём первые N product_id из metadata (без «проверок» и дедупов)
//     const productIds = (docs ?? [])
//       .map((d: any) => d?.metadata?.product_id ?? d?.metadata?.productId)
//       .filter(Boolean)
//       .slice(0, MAX_PRODUCT_RESULTS)
//       .map((id: any) => String(id));

//     if (!productIds.length) {
//       return {
//         status: 'not_found',
//         query: { title: titleQuery, brand: brandQuery || null },
//         items: [],
//       } satisfies ProductToolPayload;
//     }

//     // 3) Тянем карточки через drizzle. Если нужна сортировка — по цене убыв.
//     let rows;
//     try {
//       rows = await db.query.products.findMany({
//         where: inArray(products.id, productIds),
//         columns: { id: true, title: true, brand: true, link: true },
//         orderBy: (p, { desc }) => [desc(p.title)], // убери строку, если хочешь оставить порядок retriever’а
//         limit: MAX_PRODUCT_RESULTS,
//       });
//     } catch (e) {
//       console.error('db fetch failed', e);
//       return {
//         status: 'not_found',
//         query: { title: titleQuery, brand: brandQuery || null },
//         items: [],
//       } satisfies ProductToolPayload;
//     }

//     if (!rows?.length) {
//       return {
//         status: 'not_found',
//         query: { title: titleQuery, brand: brandQuery || null },
//         items: [],
//       } satisfies ProductToolPayload;
//     }

//     const items: ProductRecord[] = rows.map((r: any) => ({
//       id: r.id,
//       title: r.title,
//       brand: r.brand,
//       link: r.link,
//     }));

//     return {
//       status: 'found',
//       query: { title: titleQuery, brand: brandQuery || null },
//       items,
//     } satisfies ProductToolPayload;
//   },
//   {
//     name: 'find_product',
//     description: 'Ищет товары через векторный retriever и подтягивает карточки из БД.',
//     schema: z.object({ title: z.string(), brand: z.string().optional() }),
//   },
// );

const answerFaqTool = tool(
  async ({ question }: { question: string }) => {
    const normalized = question.toLowerCase();
    const match = FAQ_DATA.find((entry) => entry.keywords.some((keyword) => normalized.includes(keyword)));
    if (!match) {
      return {
        status: 'not_found',
        originalQuestion: question,
      } satisfies FaqToolPayload;
    }
    return {
      status: 'found',
      topic: match.topic,
      answer: match.answer,
      nextStep: match.nextStep,
      originalQuestion: question,
    } satisfies FaqToolPayload;
  },
  {
    name: 'answer_faq',
    description: 'Otvechaet na popularnye voprosy o dostavke, vozvratakh i oplata.',
    schema: z.object({ question: z.string() }),
  },
);

const GraphState = Annotation.Root({
  messages: Annotation<BaseMessage[]>({
    reducer: (previous, addition) => {
      if (Array.isArray(addition)) {
        return previous.concat(addition);
      }
      return previous.concat([addition]);
    },
    default: () => [],
  }),
  memory: Annotation<ShortTermMemory>({
    reducer: (previous, addition) => ({
      ...previous,
      ...addition,
    }),
    default: () => ({
      recentIntent: undefined,
      pendingClarification: null,
      orderId: null,
      productQuery: null,
      faqQuestion: null,
      askedClarificationCount: 0,
      missingInformation: [],
      verificationNeeded: false,
      lastToolUsed: null,
    }),
  }),
  toolResult: Annotation<ToolResult | null>({ default: () => null }),
  finalResponse: Annotation<string | null>({ default: () => null }),
});

type GraphStateType = typeof GraphState.State;
type GraphUpdate = Partial<GraphStateType>;

// const classifyIntentNode = async (state: GraphStateType): Promise<GraphUpdate> => {
//   const relevantMessages = state.messages.slice(-6);
//   try {
//     const classification = await intentClassifier.invoke([
//       new SystemMessage(
//         'Opredeli aktualny intent internet-magazina po poslednemu soobshcheniyu polzovatelya. Varianty: track_order, product_search, faq, general, unknown. Vse otrazhai v JSON po sheme.',
//       ),
//       new SystemMessage(
//         `Tekushchaya pamyat: order_id=${state.memory.orderId ?? 'none'}, asked_order_id=${state.memory.askedClarificationCount}`,
//       ),
//       ...relevantMessages,
//     ]);

//     const missingSet = new Set<ClarificationKey>(classification.missingInformation ?? []);
//     let orderId = state.memory.orderId ?? null;
//     if (classification.orderId) {
//       const normalized = normalizeOrderId(classification.orderId);
//       if (normalized) {
//         orderId = normalized;
//       }
//     }
//     if (classification.intent === 'track_order' && !orderId) {
//       missingSet.add('order_id');
//     }

//     let productQuery = state.memory.productQuery ?? null;
//     if (classification.productTitle) {
//       productQuery = {
//         title: classification.productTitle.trim(),
//         brand: classification.productBrand?.trim() || null,
//       };
//     }
//     if (classification.intent === 'product_search' && !(productQuery?.title)) {
//       missingSet.add('product_details');
//     }

//     const pendingClarification = missingSet.has('order_id')
//       ? 'order_id'
//       : missingSet.has('product_details')
//       ? 'product_details'
//       : missingSet.has('faq_topic')
//       ? 'faq_topic'
//       : null;

//     return {
//       memory: {
//         recentIntent: classification.intent,
//         orderId,
//         productQuery,
//         faqQuestion: classification.faqQuestion ?? state.memory.faqQuestion ?? null,
//         pendingClarification,
//         missingInformation: [...missingSet],
//       },
//     };
//   } catch (error) {
//     console.error('Intent classification failed', error);
//     return {
//       memory: {
//         recentIntent: state.memory.recentIntent ?? 'unknown',
//         pendingClarification: state.memory.pendingClarification ?? null,
//       },
//     };
//   }
// };

const classifyIntentNode = async (state: GraphStateType): Promise<GraphUpdate> => {
  const relevantMessages = state.messages.slice(-6);
  const lastUserText = extractLastUserQuestion(state.messages) ?? '';

  try {
    const classification = await intentClassifier.invoke([
      new SystemMessage(
        'Определи актуальный intent интернет-магазина по последнему сообщению пользователя. Варианты: track_order, product_search, faq, general, unknown. Верни JSON по схеме.',
      ),
      new SystemMessage(
        `Текущая память: order_id=${state.memory.orderId ?? 'none'}, asked_order_id=${
          state.memory.askedClarificationCount
        }`,
      ),
      ...relevantMessages,
    ]);

    // 1) Нормализуем orderId
    let orderId = state.memory.orderId ?? null;
    if (classification.orderId) {
      const normalized = normalizeOrderId(classification.orderId);
      if (normalized) orderId = normalized;
    }

    // 2) Сформируем набор недостающих данных
    const missingSet = new Set<ClarificationKey>(classification.missingInformation ?? []);

    // 3) Базовый intent от LLM
    let recentIntent: IntentLabel = classification.intent;

    // 4) Жёсткое правило: если сообщение похоже на FAQ и нет явного трекинга — считаем это FAQ
    if (looksLikeFAQ(lastUserText) && !looksLikeOrderTracking(lastUserText)) {
      recentIntent = 'faq';
    }

    // 5) Проставление productQuery / faqQuestion
    let productQuery = state.memory.productQuery ?? null;
    if (classification.productTitle) {
      productQuery = {
        title: classification.productTitle.trim(),
        brand: classification.productBrand?.trim() || null,
      };
    }

    let faqQuestion = state.memory.faqQuestion ?? classification.faqQuestion ?? null;
    if (recentIntent === 'faq') {
      // гарантируем, что есть вопрос
      faqQuestion = faqQuestion || lastUserText || 'faq';
      // для FAQ НИЧЕГО дополнительно не спрашиваем
      missingSet.delete('order_id');
      missingSet.delete('product_details');
    }

    // 6) Для трекинга — спрашиваем номер заказа, если его нет
    if (recentIntent === 'track_order' && !orderId) {
      missingSet.add('order_id');
    }

    // 7) Для поиска товара — если нет названия, просим детали
    if (recentIntent === 'product_search' && !productQuery?.title) {
      missingSet.add('product_details');
    }

    // 8) Определяем, что спросить первым
    const pendingClarification =
      recentIntent === 'faq'
        ? null
        : missingSet.has('order_id')
        ? 'order_id'
        : missingSet.has('product_details')
        ? 'product_details'
        : missingSet.has('faq_topic')
        ? 'faq_topic'
        : null;

    // 9) Если мы ушли из сценария трекинга в любой другой — сбрасываем счётчик «я уже спрашивала номер заказа»
    const askedClarificationCount = recentIntent === 'track_order' ? state.memory.askedClarificationCount : 0;

    return {
      memory: {
        recentIntent,
        orderId,
        productQuery,
        faqQuestion,
        pendingClarification,
        missingInformation: [...missingSet],
        askedClarificationCount,
      },
    };
  } catch (error) {
    console.error('Intent classification failed', error);
    return {
      memory: {
        recentIntent: state.memory.recentIntent ?? 'unknown',
        pendingClarification: state.memory.pendingClarification ?? null,
      },
    };
  }
};

type RoutingDecision =
  | 'ask_for_order_id'
  | 'cant_proceed_without_order'
  | 'invoke_find_order'
  | 'invoke_find_product'
  | 'invoke_answer_faq'
  | 'ask_for_product_details'
  | 'respond_general'
  | 'respond_unknown';

function routeAfterClassification(state: GraphStateType): RoutingDecision {
  const { memory } = state;

  if (memory.pendingClarification === 'order_id' && !memory.orderId) {
    return memory.askedClarificationCount > 0 ? 'cant_proceed_without_order' : 'ask_for_order_id';
  }

  if (memory.pendingClarification === 'product_details' && !memory.productQuery?.title) {
    return 'ask_for_product_details';
  }

  switch (memory.recentIntent) {
    case 'track_order':
      return memory.orderId ? 'invoke_find_order' : 'ask_for_order_id';
    case 'product_search':
      return memory.productQuery?.title ? 'invoke_find_product' : 'ask_for_product_details';
    case 'faq':
      return memory.faqQuestion ? 'invoke_answer_faq' : 'respond_unknown';
    case 'general':
      return 'respond_general';
    default:
      return 'respond_unknown';
  }
}

const askForOrderIdNode = (state: GraphStateType): GraphUpdate => ({
  finalResponse: ORDER_ID_PROMPT,
  memory: {
    pendingClarification: 'order_id',
    askedClarificationCount: state.memory.askedClarificationCount + 1,
    verificationNeeded: false,
  },
});

const cantProceedWithoutOrderNode = (): GraphUpdate => ({
  finalResponse: ORDER_ID_BLOCKED_RESPONSE,
  memory: {
    pendingClarification: null,
    verificationNeeded: false,
  },
});

const askForProductDetailsNode = (): GraphUpdate => ({
  finalResponse: PRODUCT_DETAILS_PROMPT,
  memory: {
    pendingClarification: 'product_details',
    verificationNeeded: false,
  },
});

const respondGeneralNode = (): GraphUpdate => ({
  finalResponse: GENERAL_INTENT_RESPONSE,
  memory: {
    pendingClarification: null,
    verificationNeeded: false,
  },
});

const respondUnknownNode = (): GraphUpdate => ({
  finalResponse: UNSUPPORTED_INTENT_RESPONSE,
  memory: {
    pendingClarification: null,
    verificationNeeded: false,
  },
});

const invokeFindOrderNode = async (state: GraphStateType): Promise<GraphUpdate> => {
  const orderId = state.memory.orderId;
  if (!orderId) {
    return {
      finalResponse: ORDER_ID_PROMPT,
      memory: {
        pendingClarification: 'order_id',
      },
    };
  }

  try {
    const result = (await findOrderTool.invoke({ orderId })) as OrderToolPayload;
    const success = result.status === 'found' && !!result.order;
    return {
      toolResult: {
        name: 'find_order',
        success,
        payload: result,
        message: success ? 'order_found' : 'order_missing',
      },
      memory: {
        pendingClarification: null,
        lastToolUsed: 'find_order',
        verificationNeeded: !success,
        orderId: result.orderId,
      },
    };
  } catch (error) {
    console.error('find_order tool failed', error);
    const fallback: OrderToolPayload = {
      status: 'not_found',
      orderId,
      note: 'tool_error',
    };
    return {
      toolResult: {
        name: 'find_order',
        success: false,
        payload: fallback,
        message: 'tool_error',
      },
      memory: {
        pendingClarification: null,
        lastToolUsed: 'find_order',
        verificationNeeded: true,
        orderId,
      },
    };
  }
};

const invokeFindProductNode = async (state: GraphStateType): Promise<GraphUpdate> => {
  const query = state.memory.productQuery;
  if (!query?.title) {
    return {
      finalResponse: PRODUCT_DETAILS_PROMPT,
      memory: {
        pendingClarification: 'product_details',
      },
    };
  }

  try {
    const result = (await findProductTool.invoke({
      title: query.title,
      brand: query.brand ?? '',
    })) as ProductToolPayload;
    const success = result.status === 'found' && result.items.length > 0;
    return {
      toolResult: {
        name: 'find_product',
        success,
        payload: result,
        message: success ? 'product_candidates' : 'product_not_found',
      },
      memory: {
        pendingClarification: null,
        lastToolUsed: 'find_product',
        verificationNeeded: !success,
        productQuery: result.query,
      },
    };
  } catch (error) {
    console.error('find_product tool failed', error);
    const fallback: ProductToolPayload = {
      status: 'not_found',
      query: { title: query.title, brand: query.brand ?? null },
      items: [],
    };
    return {
      toolResult: {
        name: 'find_product',
        success: false,
        payload: fallback,
        message: 'tool_error',
      },
      memory: {
        pendingClarification: null,
        lastToolUsed: 'find_product',
        verificationNeeded: true,
        productQuery: fallback.query,
      },
    };
  }
};

const invokeAnswerFaqNode = async (state: GraphStateType): Promise<GraphUpdate> => {
  const question = state.memory.faqQuestion ?? extractLastUserQuestion(state.messages) ?? 'faq';

  try {
    const result = (await answerFaqTool.invoke({ question })) as FaqToolPayload;
    const success = result.status === 'found' && !!result.answer;
    return {
      toolResult: {
        name: 'answer_faq',
        success,
        payload: result,
        message: success ? 'faq_answered' : 'faq_not_found',
      },
      memory: {
        pendingClarification: null,
        lastToolUsed: 'answer_faq',
        verificationNeeded: !success,
        faqQuestion: question,
      },
    };
  } catch (error) {
    console.error('answer_faq tool failed', error);
    const fallback: FaqToolPayload = {
      status: 'not_found',
      originalQuestion: question,
    };
    return {
      toolResult: {
        name: 'answer_faq',
        success: false,
        payload: fallback,
        message: 'tool_error',
      },
      memory: {
        pendingClarification: null,
        lastToolUsed: 'answer_faq',
        verificationNeeded: true,
        faqQuestion: question,
      },
    };
  }
};

const composeResponseNode = (state: GraphStateType): GraphUpdate => {
  const toolResult = state.toolResult;

  if (!toolResult) {
    return {
      finalResponse: UNSUPPORTED_INTENT_RESPONSE,
      memory: {
        pendingClarification: null,
        verificationNeeded: false,
      },
    };
  }

  if (toolResult.name === 'find_order') {
    const payload = toolResult.payload as OrderToolPayload;
    if (toolResult.success && payload.order) {
      const lines = [
        `Статус заказа ${payload.order.id}: ${payload.order.status}.`,
        `Ожидаемая доставка: ${payload.order.eta}.`,
        `Последнее обновление: ${payload.order.lastUpdate}.`,
        `Служба доставки: ${payload.order.carrier}.`,
      ];
      if (payload.order.items.length) {
        lines.push(`В заказе: ${payload.order.items.join(', ')}.`);
      }
      if (payload.note) {
        lines.push(payload.note);
      }
      lines.push('Если нужны дополнительные детали, напишите');
      return {
        finalResponse: lines.join('\n'),
        memory: {
          pendingClarification: null,
          askedClarificationCount: 0,
          verificationNeeded: false,
        },
      };
    }
    const apology = `Я не нашел данные по зхаказу ${payload.orderId}. Проверьте номер или обратитесь в поддержку. ${NO_DATA_APOLOGY}.`;
    return {
      finalResponse: apology,
      memory: {
        pendingClarification: null,
        askedClarificationCount: 0,
        verificationNeeded: true,
      },
    };
  }

  if (toolResult.name === 'find_product') {
    const payload = toolResult.payload as ProductToolPayload;
    if (toolResult.success && payload.items.length > 0) {
      const brandLabel = payload.query.brand ? ` (${payload.query.brand})` : '';
      const intro = `Вот что я нашел по запросу "${payload.query.title}"${brandLabel}:`;
      const lines = payload.items.slice(0, MAX_PRODUCT_RESULTS).map((item, index) => {
        const stockLabel =
          item.stock === 'in_stock' ? 'v nalichii' : item.stock === 'preorder' ? 'predzakaz' : 'net v nalichii';
        return `${index + 1}. ${item.title} - ${item.brand}, ${item.price} (${stockLabel}). ${item.description}`;
      });
      lines.push('Если нужны другие критерии (бюджет, характеристики), сообщите.');
      return {
        finalResponse: [intro, ...lines].join('\n'),
        memory: {
          pendingClarification: null,
          verificationNeeded: false,
        },
      };
    }
    const apology = `Не удалось найти товар по запросу "${payload.query.title}". попробуйте указать другие ключевые слова или обратитесь в поддержку. ${NO_DATA_APOLOGY}.`;
    return {
      finalResponse: apology,
      memory: {
        pendingClarification: null,
        verificationNeeded: true,
      },
    };
  }

  if (toolResult.name === 'answer_faq') {
    const payload = toolResult.payload as FaqToolPayload;
    if (toolResult.success && payload.answer) {
      const lines = [payload.answer];
      if (payload.nextStep) {
        lines.push(payload.nextStep);
      }
      lines.push('Если нужны дополнительные пояснения, дайте знать');
      return {
        finalResponse: lines.join('\n'),
        memory: {
          pendingClarification: null,
          verificationNeeded: false,
        },
      };
    }
    const apology = `Пока у меня нет точного ответа на вопрос "${payload.originalQuestion}". Попробуйте уточнить детали или обратитесь в поддержку. ${NO_DATA_APOLOGY}.`;
    return {
      finalResponse: apology,
      memory: {
        pendingClarification: null,
        verificationNeeded: true,
      },
    };
  }

  return {
    finalResponse: UNSUPPORTED_INTENT_RESPONSE,
    memory: {
      pendingClarification: null,
      verificationNeeded: false,
    },
  };
};

const graphBuilder = new StateGraph(GraphState);
graphBuilder.addNode('classify_intent', classifyIntentNode);
graphBuilder.addNode('ask_for_order_id', askForOrderIdNode);
graphBuilder.addNode('cant_proceed_without_order', cantProceedWithoutOrderNode);
graphBuilder.addNode('invoke_find_order', invokeFindOrderNode);
graphBuilder.addNode('invoke_find_product', invokeFindProductNode);
graphBuilder.addNode('invoke_answer_faq', invokeAnswerFaqNode);
graphBuilder.addNode('ask_for_product_details', askForProductDetailsNode);
graphBuilder.addNode('respond_general', respondGeneralNode);
graphBuilder.addNode('respond_unknown', respondUnknownNode);
graphBuilder.addNode('compose_response', composeResponseNode);

graphBuilder.addEdge(START, 'classify_intent');

graphBuilder.addConditionalEdges('classify_intent', (state) => routeAfterClassification(state as GraphStateType), {
  ask_for_order_id: 'ask_for_order_id',
  cant_proceed_without_order: 'cant_proceed_without_order',
  invoke_find_order: 'invoke_find_order',
  invoke_find_product: 'invoke_find_product',
  invoke_answer_faq: 'invoke_answer_faq',
  ask_for_product_details: 'ask_for_product_details',
  respond_general: 'respond_general',
  respond_unknown: 'respond_unknown',
});

graphBuilder.addEdge('invoke_find_order', 'compose_response');
graphBuilder.addEdge('invoke_find_product', 'compose_response');
graphBuilder.addEdge('invoke_answer_faq', 'compose_response');
graphBuilder.addEdge('compose_response', END);
graphBuilder.addEdge('ask_for_order_id', END);
graphBuilder.addEdge('ask_for_product_details', END);
graphBuilder.addEdge('cant_proceed_without_order', END);
graphBuilder.addEdge('respond_general', END);
graphBuilder.addEdge('respond_unknown', END);

const compiledGraph = graphBuilder.compile();

export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => ({}));
    const rawMessages = Array.isArray(body?.messages) ? sanitizeMessages(body.messages) : [];
    let history = rawMessages;
    if (!history.length && typeof body?.humanMsg === 'string' && body.humanMsg.trim().length > 0) {
      history = [{ role: 'user', content: body.humanMsg.trim() }];
    }

    if (!history.length) {
      return NextResponse.json(
        {
          content: 'Soobshchenie ne bylo peredano. Povtorite zapros.',
        },
        { status: 400 },
      );
    }

    const memory = deriveShortTermMemory(history);
    const langchainMessages = toLangChainMessages(history);

    const resultState = await compiledGraph.invoke({
      messages: langchainMessages,
      memory,
    });

    const finalText = resultState.finalResponse ?? UNSUPPORTED_INTENT_RESPONSE;

    return NextResponse.json({
      content: finalText,
      metadata: {
        intent: resultState.memory?.recentIntent ?? memory.recentIntent ?? 'unknown',
        pendingClarification: resultState.memory?.pendingClarification ?? null,
        orderId: resultState.memory?.orderId ?? memory.orderId ?? null,
        tool: resultState.toolResult?.name ?? null,
        verificationNeeded: resultState.memory?.verificationNeeded ?? false,
        missingInformation: resultState.memory?.missingInformation ?? [],
      },
    });
  } catch (error) {
    console.error('Chat route failed', error);
    return NextResponse.json(
      {
        content: 'Произошла ошибка при обработке запроса. Пожалуйста повторите позже.',
        metadata: {
          intent: 'unknown',
        },
      },
      { status: 500 },
    );
  }
}

function sanitizeMessages(input: unknown[]): ClientChatMessage[] {
  return input.flatMap((value) => {
    if (!value || typeof value !== 'object') {
      return [];
    }
    const maybeRole = (value as { role?: unknown }).role;
    const maybeContent = (value as { content?: unknown }).content;
    if (
      (maybeRole === 'user' || maybeRole === 'assistant' || maybeRole === 'system') &&
      typeof maybeContent === 'string'
    ) {
      const content = maybeContent.trim();
      if (!content.length) {
        return [];
      }
      return [{ role: maybeRole, content }];
    }
    return [];
  });
}

function toLangChainMessages(messages: ClientChatMessage[]): BaseMessage[] {
  return messages.map((message) => {
    switch (message.role) {
      case 'assistant':
        return new AIMessage(message.content);
      case 'system':
        return new SystemMessage(message.content);
      default:
        return new HumanMessage(message.content);
    }
  });
}

function deriveShortTermMemory(history: ClientChatMessage[]): ShortTermMemory {
  const lastUserIndex = findLastIndex(history, 'user');
  const orderId = lastUserIndex >= 0 ? extractOrderIdFromText(history[lastUserIndex].content) : null;
  const attempts = countClarificationPrompts(history, ORDER_ID_PROMPT);
  return {
    recentIntent: undefined,
    pendingClarification: null,
    orderId,
    productQuery: null,
    faqQuestion: null,
    askedClarificationCount: attempts,
    missingInformation: [],
    verificationNeeded: false,
    lastToolUsed: null,
  };
}

function normalizeOrderId(orderId: string | null | undefined): string | null {
  if (!orderId) {
    return null;
  }
  const cleaned = orderId.replace(/[^a-zA-Z0-9-]/g, '').toUpperCase();
  return cleaned.length >= 4 ? cleaned : null;
}

function extractOrderIdFromText(text: string): string | null {
  const directMatch = text.match(/(?:order|zakaz|#)\s*([a-z0-9-]{4,})/i);
  if (directMatch && directMatch[1]) {
    const normalized = normalizeOrderId(directMatch[1]);
    if (normalized) {
      return normalized;
    }
  }
  const fallbackMatches = text.match(/\b[a-z0-9-]{6,}\b/gi);
  if (fallbackMatches) {
    const candidate = fallbackMatches.find((value) => /[0-9]/.test(value));
    if (candidate) {
      return normalizeOrderId(candidate);
    }
  }
  return null;
}

function countClarificationPrompts(history: ClientChatMessage[], marker: string): number {
  const userIndices = history.reduce<number[]>((acc, message, index) => {
    if (message.role === 'user') {
      acc.push(index);
    }
    return acc;
  }, []);

  if (!userIndices.length) {
    return 0;
  }

  const lastUserIndex = userIndices[userIndices.length - 1];
  const previousUserIndex = userIndices.length > 1 ? userIndices[userIndices.length - 2] : -1;
  const windowMessages = history.slice(previousUserIndex + 1, lastUserIndex);

  return windowMessages.filter((message) => message.role === 'assistant' && message.content.includes(marker)).length;
}

function findLastIndex(list: ClientChatMessage[], role: ChatRole): number {
  for (let index = list.length - 1; index >= 0; index -= 1) {
    if (list[index].role === role) {
      return index;
    }
  }
  return -1;
}

function extractLastUserQuestion(messages: BaseMessage[]): string | null {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message._getType() === 'human') {
      const text = messageToString(message);
      if (text.length) {
        return text;
      }
    }
  }
  return null;
}

function messageToString(message: BaseMessage): string {
  if (typeof message.content === 'string') {
    return message.content;
  }
  if (Array.isArray(message.content)) {
    return message.content
      .map((part) => {
        if (typeof part === 'string') {
          return part;
        }
        if (part && typeof part === 'object' && 'text' in part && typeof part.text === 'string') {
          return part.text;
        }
        return '';
      })
      .join(' ')
      .trim();
  }
  return '';
}

function looksLikeFAQ(text: string | null | undefined): boolean {
  if (!text) return false;
  return /доставка|сколько.*доставк|срок.*доставк|когда привезут|когда приедет|возврат|обмен|оплат|как заплатить|способы оплаты/i.test(
    text,
  );
}

function looksLikeOrderTracking(text: string | null | undefined): boolean {
  if (!text) return false;
  return /статус|отслед(ить|ите)|где заказ|когда (привезут|приедет) мой заказ|order.*status|tracking/i.test(text);
}
