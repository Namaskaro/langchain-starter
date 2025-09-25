import z from 'zod';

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
