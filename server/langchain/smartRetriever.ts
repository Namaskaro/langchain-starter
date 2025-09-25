import { ContextualCompressionRetriever } from 'langchain/retrievers/contextual_compression';
import { retriever as baseRetriever } from './retriever';
import { reranker } from './reranker';

export const smartRetriever = new ContextualCompressionRetriever({
  baseRetriever,
  baseCompressor: reranker, // LangChain сам вызовет Cohere и отсортирует кандидатов
});

//smartRetriever.getRelevantDocuments(query) вернёт уже переупорядоченные кандидаты с учётом семантики запроса.
