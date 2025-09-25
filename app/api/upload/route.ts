export const runtime = 'nodejs';

import { NextResponse } from 'next/server';
// твой инициализированный drizzle
import ozonData from '../../../tableConvert.com_p11rth.json'; // твоя таблица
import { generateEmbeddings } from '../../../server/langchain/embeddings'; // твоя функция эмбеддингов
import { db } from '@/server/db';
import { products } from '@/server/db/schema';
import { sql } from 'drizzle-orm';

// --- типы ---
export type OzonRow = {
  title: string;
  brand?: string | null;
  link: string;
};

export function parseOzonData(rawRows: any[]): OzonRow[] {
  return rawRows.map((row) => ({
    title: row['title'],
    brand: row['brand'],
    link: row['link'],
    // можно добавить обработку и других полей по необходимости
  }));
}

// export async function uploadOzonData(rows: OzonRow[]): Promise<number> {
//   console.log('🔹 uploadOzonData: получено строк:', rows.length);
//   const texts = rows.map((row) => row.title?.toString().trim() ?? '');
//   console.log('🔹 Формируем эмбеддинги для:', texts.length, 'текстов');

//   const embeddings = await generateEmbeddings(texts);

//   if (!Array.isArray(embeddings) || embeddings.length !== rows.length) {
//     throw new Error(`❌ Embeddings mismatch: ${embeddings?.length ?? 'null'} vs ${rows.length}`);
//   }

//   // РЕАЛЬНАЯ вставка с возвратом количества
//   const inserted = await db
//     .insert(products)
//     .values(
//       rows.map((row, i) => ({
//         title: row.title,
//         brand: row.brand ?? null,
//         link: row.link,
//         embeddings: embeddings[i], // vector(256)
//       })),
//     )
//     // чтобы не падать на дублях и понимать фактическую вставку
//     .onConflictDoNothing({ target: products.link })
//     .returning({ id: products.id }); // drizzle вернёт массив вставленных строк

//   console.log('✅ Вставлено строк:', inserted.length);
//   return inserted.length;
// }

// === GET: при заходе на роут выполняем загрузку ===

function embeddingText(row: OzonRow): string {
  // делаем текст для эмбеддинга без URL
  const parts: string[] = [];
  if (row.brand && row.brand.trim()) parts.push(`Бренд: ${row.brand.trim()}`);
  if (row.title && row.title.trim()) parts.push(`Название: ${row.title.trim()}`);
  return parts.join(' | ');
}

export async function uploadOzonData(rows: OzonRow[]) {
  const texts = rows.map((r) => (r.title ?? '').toString().trim());
  const embeddings = await generateEmbeddings(texts);

  if (embeddings.length !== texts.length) {
    throw new Error(`Embeddings mismatch: got ${embeddings.length} for ${texts.length} texts`);
  }

  // Нормализуем brand и готовим батчи
  const mapped = rows.map((row, i) => ({
    title: row.title,
    brand: row.brand && row.brand.trim() !== '' ? row.brand : null,
    link: row.link,
    // критично: кодируем массив в формат pgvector и кастуем
    embeddings: embeddings[i],
  }));

  let total = 0;
  const CHUNK = 100; // не гони тысячестрочные INSERT’ы — безопаснее чанками
  for (let i = 0; i < mapped.length; i += CHUNK) {
    const chunk = mapped.slice(i, i + CHUNK);
    const res = await db
      .insert(products)
      .values(chunk)
      .onConflictDoNothing({ target: products.link })
      .returning({ id: products.id });

    total += res.length;
  }

  return total;
}
export async function GET() {
  const rows = parseOzonData(ozonData);
  const inserted = await uploadOzonData(rows);
  return NextResponse.json({ ok: true, inserted });
}
