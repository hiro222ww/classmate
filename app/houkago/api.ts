export class ApiError extends Error {
  constructor(public code: string, message: string) {
    super(message);
  }
}

export async function call<T = { ok: true }>(action: string, body: Record<string, unknown> = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api/school/${action}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      cache: "no-store",
    });
  } catch {
    throw new ApiError("offline", "通信が切れています。電波を確認してください。");
  }
  const json = await res.json().catch(() => null);
  if (!json?.ok) {
    throw new ApiError(json?.error ?? "server", json?.message ?? "うまくいきませんでした。もう一度お試しください。");
  }
  return json.data as T;
}
