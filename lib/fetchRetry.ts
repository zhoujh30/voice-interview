// POST helper that auto-retries on 429 (free-tier rate limit), using the
// server-provided `retryAfter` (capped). Calls onWait(secondsLeft) each second
// during the wait, and onWait(0) when done, so the UI can show a countdown.
export async function postWithRetry(
  url: string,
  body: unknown,
  onWait?: (secondsLeft: number) => void,
  maxRetries = 2,
): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });

    if (res.status !== 429 || attempt >= maxRetries) {
      onWait?.(0);
      return res;
    }

    let retryAfter = 20;
    try {
      const data = await res.clone().json();
      if (data?.retryAfter) retryAfter = Number(data.retryAfter);
    } catch {}
    retryAfter = Math.min(Math.max(Math.ceil(retryAfter), 3), 30);

    for (let s = retryAfter; s > 0; s--) {
      onWait?.(s);
      await new Promise((r) => setTimeout(r, 1000));
    }
    onWait?.(0);
  }
}
