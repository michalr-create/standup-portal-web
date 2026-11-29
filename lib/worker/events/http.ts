export const TRASY_UA = "Mozilla/5.0 (compatible; ParskaTrasy/1.0; +https://parska.pl)";
const RETRYABLE = new Set([403, 408, 429, 500, 502, 503, 504]);
const KUPBILECIK_BACKOFF_MS = [2000, 5000, 10000];

export class FetchError extends Error {
  readonly url: string;
  constructor(url: string, message: string) {
    super(`${message} (${url})`);
    this.name = "FetchError";
    this.url = url;
  }
}

export class NotFound extends FetchError {
  constructor(url: string) {
    super(url, "404");
    this.name = "NotFound";
  }
}

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export class Fetcher {
  delayMs: number;
  timeoutMs: number;
  retries: number;
  blockPauseMs: number;
  gaveUp = false;
  successes = 0;
  private last = 0;
  private blockUntil = 0;
  private consecutiveBlocks = 0;
  private cookies = new Map<string, string>();
  readonly fetchImpl: FetchLike;
  readonly sleep: (ms: number) => Promise<void>;

  constructor(options: {
    delayMs?: number;
    timeoutMs?: number;
    retries?: number;
    blockPauseMs?: number;
    fetchImpl?: FetchLike;
    sleep?: (ms: number) => Promise<void>;
  } = {}) {
    this.delayMs = options.delayMs ?? 250;
    this.timeoutMs = options.timeoutMs ?? 30_000;
    this.retries = options.retries ?? 3;
    this.blockPauseMs = options.blockPauseMs ?? 65_000;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  private async wait(): Promise<void> {
    if (this.delayMs <= 0) return;
    const elapsed = Date.now() - this.last;
    if (elapsed < this.delayMs) await this.sleep(this.delayMs - elapsed);
  }

  private storeCookies(response: Response): void {
    const lines = typeof response.headers.getSetCookie === "function" ? response.headers.getSetCookie() : [];
    for (const line of lines) {
      const pair = line.split(";")[0] ?? "";
      const eq = pair.indexOf("=");
      if (eq > 0) this.cookies.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
    }
  }

  private cookieHeader(): string {
    return [...this.cookies.entries()].map(([key, value]) => `${key}=${value}`).join("; ");
  }

  private noteFinal(code: number): void {
    if (code === 403) {
      this.consecutiveBlocks += 1;
      if (this.consecutiveBlocks >= 8) this.gaveUp = true;
    } else this.consecutiveBlocks = 0;
  }

  async get(url: string): Promise<string> {
    const kupbilecik = url.includes("kupbilecik.pl");
    let lastError: unknown = null;
    for (let attempt = 0; attempt <= this.retries; attempt += 1) {
      await this.wait();
      this.last = Date.now();
      const headers: Record<string, string> = {
        "User-Agent": TRASY_UA,
        "Accept-Language": "pl,en;q=0.5",
        Accept: "text/html,application/json;q=0.9,*/*;q=0.8",
      };
      if (kupbilecik) headers.Referer = "https://www.kupbilecik.pl/";
      const cookie = this.cookieHeader();
      if (cookie) headers.Cookie = cookie;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.timeoutMs);
      try {
        const response = await this.fetchImpl(url, { headers, redirect: "follow", signal: controller.signal });
        this.storeCookies(response);
        if (response.status === 404) throw new NotFound(url);
        if (!response.ok) {
          const error = new FetchError(url, `HTTP ${response.status}`);
          if (!RETRYABLE.has(response.status) || attempt >= this.retries) {
            this.noteFinal(response.status);
            throw error;
          }
          await this.backoff(attempt, response.status, kupbilecik);
          lastError = error;
          continue;
        }
        this.consecutiveBlocks = 0;
        this.successes += 1;
        return await response.text();
      } catch (error) {
        if (error instanceof NotFound || (error instanceof FetchError && !String(error.message).startsWith("HTTP"))) throw error;
        if (error instanceof FetchError) throw error;
        lastError = error;
        if (attempt >= this.retries) {
          this.consecutiveBlocks = 0;
          throw new FetchError(url, error instanceof Error ? error.name : "Error");
        }
        await this.backoff(attempt, null, kupbilecik);
      } finally {
        clearTimeout(timer);
      }
    }
    throw new FetchError(url, lastError instanceof Error ? lastError.message : "fetch failed");
  }

  private async backoff(attempt: number, code: number | null, kupbilecik: boolean): Promise<void> {
    if (kupbilecik) {
      if (code === 403 || code === 429) this.delayMs = Math.min(1500, Math.max(this.delayMs, 1000));
      await this.sleep(KUPBILECIK_BACKOFF_MS[Math.min(attempt, KUPBILECIK_BACKOFF_MS.length - 1)]!);
      return;
    }
    if (code === 403 || code === 429) {
      this.delayMs = Math.min(1500, Math.max(this.delayMs, 1000));
      if (Date.now() >= this.blockUntil) {
        const pause = code === 403 ? this.blockPauseMs : Math.min(8000, 1500 * (attempt + 1));
        await this.sleep(pause);
        this.blockUntil = Date.now() + Math.max(pause, 1000);
        return;
      }
    }
    await this.sleep(Math.min(8000, 1500 * (attempt + 1)));
  }
}
