import { readFile } from 'node:fs/promises';
import { RecursiveCharacterTextSplitter } from 'langchain/text_splitter';
import path from 'path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export async function splitText() {
  try {
    const filePath = path.resolve(__dirname, '../../public/scrimba.txt');
    const text = await readFile(filePath, 'utf8');

    const splitter = new RecursiveCharacterTextSplitter({
      chunkSize: 500,
      separators: ['\n\n', '\n', ' ', ''],
      chunkOverlap: 50,
    });
    const outputText = await splitter.createDocuments([text]);
    console.log(outputText);
    return outputText;
  } catch (error) {
    console.log(error);
  }
}

splitText();
