export async function onRequestGet({ env }) {
  return new Response(
    JSON.stringify({
      status: "ok",
      hasServerKey: Boolean(env.GEMINI_API_KEY),
      model: env.GEMINI_MODEL || "gemini-2.5-flash",
    }),
    {
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
      },
    }
  );
}
