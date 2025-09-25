import { OpenAIEmbeddings } from '@langchain/openai';
import { openai } from './models/openai';

export async function generateEmbeddings(texts: string[]): Promise<number[][]> {
  const inputs = texts.map((t) => (t ?? '').toString().trim()).filter((t) => t.length > 0);

  if (inputs.length === 0) return [];

  const embeddings = new OpenAIEmbeddings({
    model: 'text-embedding-3-small',
    dimensions: 256,
  });

  // embedDocuments автоматически батчит запросы и вернёт number[][]
  const vectors = await embeddings.embedDocuments(inputs);
  return vectors;
}
