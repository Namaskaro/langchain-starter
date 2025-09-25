import { Document } from '@langchain/core/documents';
import { OpenAIEmbeddings } from '@langchain/openai';

export async function uploadData(data: Document[]) {
  const embeddings = await new OpenAIEmbeddings({
    model: 'text-embedding-3-large',
    dimensions: 1536,
  });

  const embeddingData = data.map((doc) => `${doc.pageContent}`);

  const vectors = await embeddings.embedDocuments(embeddingData);

  const docs = data.map((doc, i) => ({
    content: doc.pageContent,
    embeddings: vectors,
    metadata: { ...doc.metadata, source: 'scrimba.txt', chunk: i },
  }));
}
