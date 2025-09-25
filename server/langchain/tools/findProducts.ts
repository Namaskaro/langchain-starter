// productSearch.ts
import { smartRetriever } from '../smartRetriever';
import { db } from '../../db/index';
import * as schema from '../../db/schema'; // таблицы/колонки Drizzle
import { and, eq, inArray, asc, sql } from 'drizzle-orm';

type FindProductInput = {
  title?: string;
  brand?: string;
  limit?: number;
  inStock?: boolean; // опционально
};

const buildQueryText = (title?: string, brand?: string) => [brand, title].filter(Boolean).join(' ').trim();

export async function findProducts(input: FindProductInput) {
  const { title = '', brand = '', limit = 10, inStock } = input;

  const queryText = buildQueryText(title, brand);

  // 1) кандидаты уже переупорядочены Cohere
  const docs = await smartRetriever.getRelevantDocuments(queryText);
  if (!docs.length) return [];

  // 2) собираем ID товаров (с запасом)
  const candidateIds = Array.from(
    new Set(
      docs
        .map((d) => (d.metadata as any)?.productId as number | undefined)
        .filter((x): x is number => typeof x === 'number'),
    ),
  ).slice(0, Math.max(limit * 3, 60));

  if (!candidateIds.length) return [];

  // 3) тянем карточки через Drizzle и сортируем по цене ↑
  //    (если хочешь жёстко зафиксировать бренд, раскомментируй eq)
  const whereClauses = [
    inArray(schema.products.id, candidateIds),
    ...(inStock != null ? [eq(schema.products.inStock, inStock)] : []),
    // ...(brand ? [eq(schema.products.brand, brand)] : []),
  ].filter(Boolean) as any[];

  const items = await db
    .select({
      id: schema.products.id,
      title: schema.products.title,
      brand: schema.products.brand,
      price: schema.products.price,
      inStock: schema.products.inStock,
    })
    .from(schema.products)
    .where(whereClauses.length ? and(...whereClauses) : undefined)
    // Цена по возрастанию; чтобы price NULL уходил в конец — используем COALESCE
    .orderBy(sql`COALESCE(${schema.products.price}, 2147483647) ASC`, asc(schema.products.id))
    .limit(limit);

  return items;
}
