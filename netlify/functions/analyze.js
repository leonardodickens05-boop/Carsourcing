/**
 * Netlify serverless function — AI photo analysis.
 *
 * The browser POSTs { image: <data URL>, prompt: <string> }. This function
 * attaches the Anthropic API key (kept in the ANTHROPIC_API_KEY environment
 * variable, never exposed to the client), forwards the image + prompt to the
 * Claude Messages API, and returns { text, verdict } back to the app.
 *
 * Set the key once with the Netlify CLI:
 *   netlify env:set ANTHROPIC_API_KEY sk-ant-...
 */

const MODEL = process.env.ANTHROPIC_MODEL || "claude-sonnet-5";
const API_URL = "https://api.anthropic.com/v1/messages";

exports.handler = async function (event) {
  const headers = { "Content-Type": "application/json" };

  if (event.httpMethod !== "POST") {
    return { statusCode: 405, headers, body: JSON.stringify({ error: "Method not allowed." }) };
  }

  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) {
    return {
      statusCode: 500,
      headers,
      body: JSON.stringify({ error: "The AI service isn't configured yet (missing API key on the server)." })
    };
  }

  let body;
  try {
    body = JSON.parse(event.body || "{}");
  } catch (e) {
    return { statusCode: 400, headers, body: JSON.stringify({ error: "Invalid request body." }) };
  }

  const { image, prompt } = body;
  if (!image || !prompt) {
    return { statusCode: 400, headers, body: JSON.stringify({ error: "Missing image or prompt." }) };
  }

  // Split a data URL ("data:image/jpeg;base64,....") into media type + data.
  const match = /^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/s.exec(image);
  if (!match) {
    return { statusCode: 400, headers, body: JSON.stringify({ error: "Image must be a base64 data URL." }) };
  }
  const mediaType = match[1];
  const base64 = match[2];

  const system =
    "You are an expert used-car inspector helping a non-mechanic buyer. Be concise, practical and honest. " +
    "Reply with 2-3 short plain-English sentences of assessment. " +
    "Then, on a new line, output exactly one of: 'VERDICT: pass', 'VERDICT: warning', or 'VERDICT: flag' — " +
    "pass = looks fine, warning = worth a closer look, flag = a real problem the buyer should act on.";

  try {
    const resp = await fetch(API_URL, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": key,
        "anthropic-version": "2023-06-01"
      },
      body: JSON.stringify({
        model: MODEL,
        max_tokens: 400,
        system,
        messages: [
          {
            role: "user",
            content: [
              { type: "image", source: { type: "base64", media_type: mediaType, data: base64 } },
              { type: "text", text: prompt }
            ]
          }
        ]
      })
    });

    if (!resp.ok) {
      const detail = await resp.text().catch(() => "");
      console.error("Anthropic API error:", resp.status, detail);
      return {
        statusCode: 502,
        headers,
        body: JSON.stringify({ error: "The AI provider returned an error. Please try again in a moment." })
      };
    }

    const data = await resp.json();
    const text = Array.isArray(data.content)
      ? data.content.filter((b) => b.type === "text").map((b) => b.text).join("\n").trim()
      : "";

    return { statusCode: 200, headers, body: JSON.stringify({ text }) };
  } catch (err) {
    console.error("Analyze function failed:", err);
    return {
      statusCode: 500,
      headers,
      body: JSON.stringify({ error: "Something went wrong contacting the AI service." })
    };
  }
};
