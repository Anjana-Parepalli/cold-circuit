/** The API on this machine, with memory for storage: `node cloud/dev.ts`. `npm run dev` forwards /api to it. */
import { createServer } from "node:http";
import type { APIGatewayProxyEventV2 } from "aws-lambda";
import { createHandler } from "./handler.ts";
import { memoryStore } from "./memory.ts";

const handle = createHandler(memoryStore(), undefined, undefined, process.env.PATIENCE ? { turn: Number(process.env.PATIENCE), gone: 2.5 * Number(process.env.PATIENCE) } : undefined), port = Number(process.env.PORT ?? 8787);
createServer(async (req, res) => {
  let body = "";
  for await (const chunk of req) body += chunk;
  const out = await handle({ rawPath: req.url!.split("?")[0], rawQueryString: req.url!.split("?")[1] ?? "", headers: req.headers, body, isBase64Encoded: false, requestContext: { http: { method: req.method } } } as unknown as APIGatewayProxyEventV2);
  res.writeHead(out.statusCode!, out.headers as Record<string, string>).end(out.body);
}).listen(port, "127.0.0.1", () => console.log(`API on http://127.0.0.1:${port}`));
