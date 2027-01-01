// Example for a private inference service with its own request and response shape.
// Run with --provider ./examples/provider.mjs --endpoint https://your-service.example/generate
export function build({ model, system, task, observation, partial }) {
  return {
    engine: model,
    instruction: system,
    query: task,
    evidence: { text: observation, partial },
  };
}
export async function run(payload, { endpoint }) {
  const res = await fetch(endpoint, {
    method: "POST",
    redirect: "error",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(60000),
  });
  if (!res.ok) throw Error("Inference failed: HTTP " + res.status);
  const { result, metrics } = await res.json();
  return { answer: result, usage: metrics };
}
