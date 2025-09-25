import { StringOutputParser } from '@langchain/core/output_parsers';
import { PromptTemplate } from '@langchain/core/prompts';
import { ChatOpenAI } from '@langchain/openai';
import { RunnablePassthrough, RunnableSequence } from '@langchain/core/runnables';
import 'dotenv/config';

const llm = new ChatOpenAI({ apiKey: process.env.OPENAI_API_KEY });

const punctuationTemplate = `Given a sentence, add punctuation where needed.
      sentence: {sentence}
      sentence with punctuation:
`;

const punctuationPrompt = PromptTemplate.fromTemplate(punctuationTemplate);

const grammarTemplate = `Given a sentence correct the grammar.
      sentence: {punctuated_sentence}
      sentence with correct grammar:
`;

const grammarPrompt = PromptTemplate.fromTemplate(grammarTemplate);

const punctuationChain = RunnableSequence.from([punctuationPrompt, llm, new StringOutputParser()]);

const grammarChain = RunnableSequence.from([grammarPrompt, llm, new StringOutputParser()]);

const translationTemplate = `Given a sentence, translate that sentence into {language}.
sentence: {grammatically_correct_sentence}
translated sentence:
`;

const translationPrompt = PromptTemplate.fromTemplate(translationTemplate);

const translationChain = RunnableSequence.from([translationPrompt, llm, new StringOutputParser()]);

const chain = RunnableSequence.from([
  {
    punctuated_sentence: punctuationChain,
    original_input: new RunnablePassthrough(),
  },
  {
    grammatically_correct_sentence: grammarChain,
    language: ({ original_input }) => original_input.language,
  },
  translationChain,
]);

const response = await chain.invoke({
  sentence: 'I dont liked mondays',
  language: 'russian',
});

console.log(response);
