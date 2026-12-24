import {
  explanationSchema,
  type ExplainRequest,
  type Explanation,
} from "@screen-buddy/annotations";

function hostError(status: number) {
  if (status === 413) return "This image is too large for the server. Try a smaller screenshot.";
  if (status === 408 || status === 504)
    return "The server took too long to reply. Please try again.";
  if (status === 429) return "The server is busy. Please try again in a minute.";
  return "Buddy couldn’t answer that. Please try again.";
}

/** Asks through this site's server, with the visitor's key if there is one. */
export async function explainRemote(
  request: ExplainRequest,
  apiKey: string,
  signal: AbortSignal,
): Promise<Explanation> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (apiKey) headers.Authorization = "Bearer " + apiKey;
  const response = await fetch("/api/explain", {
    method: "POST",
    headers,
    redirect: "error",
    signal,
    body: JSON.stringify(request),
  });
  // The hosting platform may return an HTML or plain-text error before the
  // route runs. Never insert its response body into the explanation panel.
  const body: unknown = response.headers.get("content-type")?.includes("application/json")
    ? await response.json().catch(() => null)
    : null;
  if (!response.ok)
    throw new Error(
      body && typeof body === "object" && "error" in body && typeof body.error === "string"
        ? body.error
        : hostError(response.status),
    );
  const result = explanationSchema.safeParse(body);
  if (!result.success) throw new Error("The answer was incomplete. Please try again.");
  return result.data;
}
