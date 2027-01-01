export function describeAiError(e: unknown): string {
  const raw = e instanceof Error ? e.message : String(e);
  const status = (e as { status?: number } | null)?.status;
  if (status === 401 || status === 403 || /invalid x-api-key|API key not valid|Incorrect API key|API_KEY_INVALID|User not found|No auth credentials/i.test(raw)) {
    return "The provider rejected its credentials. Contact the owner.";
  }
  if (status === 404 || /model.*not.?found|not_found_error|does not exist/i.test(raw)) {
    return "The owner needs to check the model assigned to this code.";
  }
  if (status === 402 || status === 429 || /rate.?limit|quota|RESOURCE_EXHAUSTED/i.test(raw)) {
    return "Your AI provider is limiting requests or the account is out of credit. Try again shortly.";
  }
  if (/ENOTFOUND|ECONNRESET|ECONNREFUSED|ETIMEDOUT|fetch failed|Connection error/i.test(raw)) {
    return "Could not reach your AI provider. Check the internet connection.";
  }
  return raw.length > 300 ? raw.slice(0, 300) + "…" : raw;
}
