import dotenv from "dotenv";

dotenv.config({ path: "server/.env" });

const response = await fetch(
  "https://api.groq.com/openai/v1/chat/completions",
  {
    method: "POST",
    headers: {
      Authorization: `Bearer ${process.env.GROQ_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: "openai/gpt-oss-120b",
      messages: [{ role: "user", content: "Reply with exactly: GROQ WORKING" }],
      max_completion_tokens: 128,
      reasoning_effort: "low",
    }),
  }
);

const data = await response.json();

console.log("HTTP:", response.status);
console.log("Model:", data.model);
console.log("Content:", data.choices?.[0]?.message?.content);
console.log("Error:", data.error);
