import { randomInt } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage } from "node:http";
import { once } from "node:events";
import { z } from "zod";

export const canvasHost = "canvas.example.com";
export const canvasToken = "disposable-canvas-token";
export const filename = "launch-check.pdf";
export const phrase = "Copper owls calibrate the midnight compass";
export const mailpitOrigin = `http://127.0.0.1:${process.env.E2E_MAIL_PORT ?? "58180"}`;

const messageSchema = z.object({
  from: z.string().email(),
  to: z.string().email().endsWith("@example.test"),
  subject: z.string(),
  text: z.string(),
  html: z.string(),
});

async function deliverMail(request: IncomingMessage) {
  const buffers: Uint8Array[] = [];
  for await (const chunk of request) buffers.push(Buffer.from(chunk));
  const mail = messageSchema.parse(JSON.parse(Buffer.concat(buffers).toString()));
  const reply = await fetch(`${mailpitOrigin}/api/v1/send`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      From: { Email: mail.from },
      To: [{ Email: mail.to }],
      Subject: mail.subject,
      Text: mail.text,
      HTML: mail.html,
    }),
    signal: AbortSignal.timeout(5_000),
  });
  return new Response(JSON.stringify({ id: "mailpit" }), { status: reply.ok ? 200 : 502 });
}

export async function startFixtures() {
  const courseId = String(randomInt(100_000, 2_000_000_000));
  const fileId = courseId;
  // a distinct hash makes every run exercise download and extraction rather than replay the PDF cache
  const pdf = Buffer.concat([
    readFileSync(new URL("../fixtures/launch-check.pdf", import.meta.url)),
    Buffer.from(`\n% run ${fileId}\n`),
  ]);
  const course = { id: courseId, name: "Launch QA", course_code: "LAUNCH", workflow_state: "available" };
  const coursePath = `/api/v1/courses/${courseId}`;
  const file = {
    id: fileId,
    filename,
    display_name: filename,
    "content-type": "application/pdf",
    size: pdf.length,
    url: `https://${canvasHost}/files/${fileId}/download`,
  };

  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      if (url.pathname === "/emails" && req.method === "POST") {
        const reply = await deliverMail(req);
        res.writeHead(reply.status, { "content-type": "application/json" });
        res.end(await reply.text());
        return;
      }

      if (req.method !== "GET" || req.headers.authorization !== `Bearer ${canvasToken}`) {
        res.writeHead(401).end();
        return;
      }
      switch (url.pathname) {
        case "/api/v1/courses":
          res.end(JSON.stringify(url.searchParams.get("enrollment_state") === "active" ? [course] : []));
          break;
        case "/api/v1/users/self/enrollments":
          res.end(JSON.stringify([{ course_id: courseId, enrollment_state: "active" }]));
          break;
        case coursePath:
          res.end(JSON.stringify(course));
          break;
        case `${coursePath}/modules`:
        case `${coursePath}/assignments`:
          res.end("[]");
          break;
        case `${coursePath}/files`:
          res.end(JSON.stringify([file]));
          break;
        case `${coursePath}/files/${fileId}`:
          res.end(JSON.stringify(file));
          break;
        case `/files/${fileId}/download`:
          res.writeHead(200, { "content-type": "application/pdf", "content-length": pdf.length }).end(pdf);
          break;
        default:
          res.writeHead(404).end();
      }
    } catch {
      res.writeHead(502).end();
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing fixture port");
  return { server, courseId, fileId, origin: `http://127.0.0.1:${address.port}` };
}
