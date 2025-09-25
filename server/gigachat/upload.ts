import { db } from '../db';
import { products } from '../db/schema';
import { generateEmbeddings } from './embeddings';
import ozonData from '../../tableConvert.com_p11rth.json';

export type OzonRow = {
  title: string;
  brand: string;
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

const rows = parseOzonData(ozonData);
console.log('📦 rows:', rows);

export async function uploadOzonData(rows: OzonRow[]) {
  console.log('🔹 uploadOzonData: получено строк:', rows.length);
  const texts = rows.map((row) => row.title);
  console.log('🔹 Формируем эмбеддинги для:', texts.length, 'текстов');

  const embeddings = await generateEmbeddings(texts);

  if (!embeddings) {
    console.error('❌ Ошибка генерации эмбеддингов или длины не совпадают');
    console.log('➡️ embeddings:', embeddings);
    return;
  }

  try {
    await db.insert(products).values(
      rows.map((row, i) => ({
        title: row.title,
        brand: row.brand,
        link: row.link,
        embeddings: embeddings[i],
      })),
    );
    console.log('✅ Данные успешно вставлены в БД');
  } catch (err) {
    console.error('❌ Ошибка при вставке в базу данных:', err);
  }
}
