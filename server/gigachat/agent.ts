// import fs from 'fs';
// import path from 'path';
// import { Agent as HttpsAgent } from 'node:https';

// let httpsAgent: HttpsAgent;

// const certPath = path.resolve('../../russian-ca-bundle.pem');

// if (fs.existsSync(certPath)) {
//   // Если файл сертификата есть, создаём HttpsAgent с проверкой
//   const ca = fs.readFileSync(certPath, 'utf-8');

//   httpsAgent = new HttpsAgent({
//     ca,
//     rejectUnauthorized: true, // ✅ безопасность включена
//     keepAlive: true,
//   });

//   console.log('✅ HttpsAgent создан с сертификатом НУЦ Минцифры');
// } else {
//   // Если файла нет, падаем или делаем fallback (например, для dev)
//   console.warn('⚠️ Файл сертификата mincifry_root_ca.crt не найден. HTTPS-запросы могут падать.');
//   httpsAgent = new HttpsAgent({
//     rejectUnauthorized: false, // только dev fallback
//     keepAlive: true,
//   });
// }

// export { httpsAgent };

// lib/httpsAgent.ts
import fs from 'fs';
import path from 'path';
import tls from 'node:tls';
import { Agent as HttpsAgent } from 'node:https';

export function createHttpsAgent() {
  // можно задать путь через .env.local -> CA_BUNDLE_PATH=./certs/russian-ca-bundle.pem
  const rel = process.env.CA_BUNDLE_PATH ?? './russian-ca-bundle.pem';
  const certPath = path.isAbsolute(rel) ? rel : path.join(process.cwd(), rel);

  // читаем PEM как текст
  const caText = fs.readFileSync(certPath, 'utf8');

  // если в файле несколько PEM-блоков — разложим их в массив
  const pemBlocks = caText
    .split(/-----END CERTIFICATE-----/g)
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => s + '\n-----END CERTIFICATE-----\n');

  // ДОБАВЛЯЕМ к стандартным корням Node, а не заменяем их
  const ca = [...tls.rootCertificates, ...pemBlocks];

  return new HttpsAgent({
    ca,
    rejectUnauthorized: true,
    keepAlive: true,
  });
}
