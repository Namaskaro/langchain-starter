/* eslint-disable @typescript-eslint/no-explicit-any */
import { HumanMessage, SystemMessage } from '@langchain/core/messages';
import { ChatOpenAI } from '@langchain/openai';
import z, { ZodTypeAny } from 'zod';

export type Intent = 'find_order' | 'find_product' | 'answer_faq' | 'mix_intense' | 'unknown';

const IntentSchema = z.object({
  intent: z.enum(['find_order', 'find_product', 'answer_faq', 'mix_intense', 'unknown']),
});
type IntentOnly = z.infer<typeof IntentSchema>;

// 2) Контейнер с вашими схемами для каждого интента (передаёте снаружи)
type Schemas = Record<Intent, ZodTypeAny>;

export async function classifyIntent(
  text: string,
  schemas: Schemas,
): Promise<{ intent: any; data: Record<string, any> }> {
  const system = [
    'Вы — строгий классификатор интента для e-commerce-ассистента.',
    'Возвращайте ТОЛЬКО компактный JSON-объект, без пояснений.',
    'Поле `intent` должно быть одним из: find_order | find_product | answer_faq | mix_intense | unknown.',
    'Учитывайте русский и английский. Будьте консервативны; при сомнениях возвращайте unknown.',
    '',
    'Эвристики:',
    '- find_order: упоминания номера/ID заказа, трекинга, статуса.',
    '- find_product: поиск/подбор товара, бренда, модели.',
    '- answer_faq: доставка/оплата/возврат/гарантия/инструкции.',
    '- mix_intense: в одном сообщении комбинируются ≥2 разных намерения.',
    '',
    'Правила для mix_intense:',
    '1) Найдены признаки как минимум двух классов — вернуть mix_intense.',
    '2) Две фразы с разными целями — вернуть mix_intense.',
    '3) Если намерение одно — вернуть одиночный интент.',
    '4) При сомнениях между одиночным и смешанным — mix_intense.',
    '',
    'Примеры (строго JSON):',
    'П: «Где мой заказ 45892?» → {"intent":"find_order"}',
    'П: «Найди кроссовки Converse 39 размер» → {"intent":"find_product"}',
    'П: «Сколько стоит доставка до Саратова и как оплатить?» → {"intent":"answer_faq"}',
    'П: «Найди Sony PlayStation 5 и скажи, сколько будет стоить доставка в Саратов» → {"intent":"mix_intense"}',
    'П: «Купил у вас недавно наушники Apple AirPods, хочу оформить возврат» → {"intent":"mix_intense"}',
    'П: «Где мой заказ №934-22 и есть ли в наличии iPhone 15?» → {"intent":"mix_intense"}',
    'П: «Привет» → {"intent":"unknown"}',
  ].join('\n');

  const EXTRACT_SYS = (intent: Intent) =>
    `Ты извлекаешь структуру для интента ${intent}. Верни ТОЛЬКО JSON строго по Zod-схеме. Не выдумывай фактов.`;

  const examples: Array<{ user: string; intent: Intent }> = [
    { user: 'Где мой заказ 45892?', intent: 'find_order' },
    { user: 'заказ № 934-22, подскажи статус', intent: 'find_order' },
    { user: 'найди кеды Converse 39 размер', intent: 'find_product' },
    { user: 'product: iPhone 15 Pro, 256gb', intent: 'find_product' },
    { user: 'как оплатить картой? и сколько стоит доставка?', intent: 'answer_faq' },
    { user: 'faq по возврату и гарантии', intent: 'answer_faq' },
    { user: 'Найди Sony PlayStation 5 и скажи, сколько будет стоить доставка в Саратов', intent: 'mix_intense' },
    { user: 'Купил у вас недавно наушники Apple AirPods, хочу оформить возврат', intent: 'mix_intense' },
    { user: 'Где мой заказ №934-22 и есть ли в наличии iPhone 15?', intent: 'mix_intense' },
    { user: 'Подбери ноутбук для работы и подскажи, как оформить рассрочку', intent: 'mix_intense' },
    { user: 'привет', intent: 'unknown' },
  ];

  const llm = new ChatOpenAI({
    model: 'gpt-4o',
    temperature: 0,
    // Просим строгий JSON от модели
    modelKwargs: { response_format: { type: 'json_object' } },
    // Ключ возьмётся из process.env.OPENAI_API_KEY
  });

  // a) Интент строго по Zod
  const intentRes = await llm
    .withStructuredOutput(IntentSchema)
    .invoke([new SystemMessage(system), new HumanMessage(text)]);
  const intent = (intentRes as IntentOnly).intent;

  // b) Извлечение данных строго по вашей Zod-схеме для выбранного интента
  const schema = schemas[intent];
  const data = await llm
    .withStructuredOutput(schema)
    .invoke([new SystemMessage(EXTRACT_SYS(intent)), new HumanMessage(text)]);

  return { intent, data };
}
