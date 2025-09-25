import { ChatOpenAI } from '@langchain/openai';

export const openai = new ChatOpenAI({ modelName: 'gpt-4o' });
