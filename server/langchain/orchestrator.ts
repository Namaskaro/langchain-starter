import { ChatOpenAI } from "@langchain/openai";
import { HumanMessage, SystemMessage, AIMessage, ToolMessage } from "@langchain/core/messages";
import { tool } from "@langchain/core/tools";
import { ChatPromptTemplate } from "@langchain/core/prompts";
import z from "zod";
import {
  StateGraph,
  Annotation,
  END,
  MemorySaver,
} from "@langchain/langgraph";
import { ToolNode, toolsCondition } from "@langchain/langgraph/prebuilt";


const OutputProductSchema = z.object({
  id: z.string(),
  title: z.string(),
  brand: z.string(),
  price: z.number(),
  link: z.string(),
});

export const FindProductOutputSchema = z.object({
  parts: z.object({
    intro: z.string(),
    products: z.array(OutputProductSchema),
  }),
});

const AnswerFaqOutputSchema = z.object({
  topic: z.enum(["доставка", "оплата", "возврат", "гарантия", "другое"]),
  answer: z.string(),              
  location: z.string().optional(), 
  links: z.array(z.string().url()).optional(),
});

const FindOrderOutputSchema = z.object({
  order_id: z.string().optional(),
  status: z.string().optional(),
  eta: z.string().optional(),
  notes: z.string().optional(),
});

const MixBlockSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("product"), data: FindProductOutputSchema }),
  z.object({ kind: z.literal("faq"),     data: AnswerFaqOutputSchema }),
  z.object({ kind: z.literal("order"),   data: FindOrderOutputSchema }),
]);

const MixIntenseOutputSchema = z.object({
  blocks: z.array(MixBlockSchema).min(2), // микс = минимум два разных блока
});

export const schemas = {
  find_product: FindProductOutputSchema,
  mix_intense: MixIntenseOutputSchema,
  find_order: FindOrderOutputSchema,
  answer_faq: AnswerFaqOutputSchema
}


// ---------- 0) Инструменты ----------
export const findOrder = tool(({ orderId }) => `results(${orderId})`, {
  name: "find_order",
  description: "Ищет в базе данных заказ с номером, который прислал пользователь",
  schema: z.object({ orderId: z.string() }),
});

export const findProduct = tool(({ title, brand }) => `Look what i found(${brand ?? ""})|(${title})`, {
  name: "find_product",
  description: "Ищет товары в базе данных, подходящие по запросу пользователя",
  schema: z.object({ title: z.string(), brand: z.string().optional().default("") }),
});

export const answerFaq = tool(({ question }) => `Answer your ${question}`, {
  name: "answer_faq",
  description: "Ищет ответы на вопросы которые задает пользователь. Поиск из базы данных",
  schema: z.object({ question: z.string() }),
});