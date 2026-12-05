import { answer } from "../lib/croma.mjs";

export default async function handler(req, res) {
  const url = new URL(req.url, "http://localhost");
  const { status, body, headers } = await answer(req.query.name, url.searchParams);
  for (const [key, value] of Object.entries(headers)) res.setHeader(key, value);
  res.status(status).send(body);
}
