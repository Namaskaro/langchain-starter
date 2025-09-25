import { CohereRerank } from "@langchain/cohere";

// multilingual модель — если смешанные RU/EN запросы и каталоги
export const reranker = new CohereRerank({
  apiKey: process.env.COHERE_API_KEY!,
  model: "rerank-multilingual-v3.0", // или "rerank-english-v3.0"
  topN: 100, // сколько максимум документов отдавать после rerank
});