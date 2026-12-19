export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    credentials: "include",
    headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
    ...init,
  });
  if (response.status === 401) {
    const error = new Error("unauthorized");
    error.name = "Unauthorized";
    throw error;
  }
  if (!response.ok) throw new Error(`api ${response.status}`);
  return (await response.json()) as T;
}
