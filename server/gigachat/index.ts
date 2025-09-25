import GigaChat from 'gigachat';
import { Agent as HttpAgent } from 'node:http';
import { Agent as HttpsAgent } from 'node:https';

export const httpAgent = new HttpAgent({});
export const httpsAgent = new HttpsAgent({});

export const giga = new GigaChat({
  credentials: process.env.GIGA_AUTH_KEY,
  scope: 'GIGACHAT_API_PERS',
  model: 'GigaChat',
});
