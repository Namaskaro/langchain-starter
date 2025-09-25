import { PromptTemplate } from '@langchain/core/prompts';
import { GigaChat } from 'langchain-gigachat';
import { StringOutputParser } from '@langchain/core/output_parsers';
import { PGVectorStore } from '@langchain/community/vectorstores/pgvector';
import { OpenAIEmbeddings } from '@langchain/openai';

const embeddings = new OpenAIEmbeddings({ model: 'text-embedding-3-small' });

const vectorStore = await PGVectorStore.initialize(embeddings, {
  postgresConnectionOptions: {
    host: process.env.PGHOST,
    port: Number(process.env.PGPORT ?? 5432),
    user: process.env.PGUSER,
    password: process.env.PGPASSWORD,
    database: process.env.PGDATABASE,
  },
  tableName: 'documents',
  // настраиваем имена колонок, если нужны кастомы
  columns: {
    idColumnName: 'id',
    vectorColumnName: 'embedding',
    contentColumnName: 'content',
    metadataColumnName: 'metadata',
  },
  distanceStrategy: 'cosine',
});

const llm = new GigaChat({
  model: 'GigaChat-2-Pro',
  credentials: process.env.GIGA_AUTH_KEY!,
  timeout: 600,
});

const retriever = vectorStore.asRetriever();

const userInput = 'Philips One Blade is ther best trimmer in the entire world';

const chatTemplate = 'Give the answer on customer question, that depends on {product}';

const chatPrompt = PromptTemplate.fromTemplate(chatTemplate);

const chain = chatPrompt.pipe(llm).pipe(new StringOutputParser()).pipe(retriever);

const response = await chain.invoke({
  product: userInput,
});

console.log(response);
