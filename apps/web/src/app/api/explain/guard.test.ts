import { describe, expect, it } from "vitest";
import { bearerKey, clientId, HttpError, serverKey, SpendLimiter } from "./guard";

describe("SpendLimiter", () => {
  const catch429 = (run: () => unknown) => {
    try {
      run();
    } catch (error) {
      expect(error).toBeInstanceOf(HttpError);
      return error as HttpError;
    }
    throw new Error("expected a 429");
  };

  it("limits each client per minute and recovers afterwards", () => {
    let now = 0;
    const limiter = new SpendLimiter(() => now);
    for (let i = 0; i < 10; i += 1) limiter.acquire("a")();
    const error = catch429(() => limiter.acquire("a"));
    expect(error.status).toBe(429);
    expect(Number(error.headers["Retry-After"])).toBeGreaterThan(0);
    limiter.acquire("b")();
    now = 60_001;
    limiter.acquire("a")();
  });

  it("caps the total even across spoofed client ids", () => {
    const limiter = new SpendLimiter(() => 0);
    for (let i = 0; i < 60; i += 1) limiter.acquire(`client-${i}`)();
    expect(catch429(() => limiter.acquire("fresh")).status).toBe(429);
  });

  it("caps concurrent requests and frees a slot once, however often release runs", () => {
    const limiter = new SpendLimiter(() => 0);
    const releases = [1, 2, 3, 4].map((i) => limiter.acquire(`c${i}`));
    catch429(() => limiter.acquire("c5"));
    releases[0]!();
    releases[0]!();
    limiter.acquire("c6");
    catch429(() => limiter.acquire("c7"));
  });

  it("stays bounded when many distinct clients appear over time", () => {
    let now = 0;
    const limiter = new SpendLimiter(() => now);
    for (let i = 0; i < 3000; i += 1) {
      now = i * 1000;
      limiter.acquire(`client-${i}`)();
    }
    expect(
      (limiter as unknown as { clients: Map<string, number[]> }).clients.size,
    ).toBeLessThanOrEqual(1000);
  });
});

describe("keys and clients", () => {
  it("parses bearer keys", () => {
    expect(bearerKey(null)).toBeNull();
    expect(bearerKey("Bearer sk-abcdefgh")).toBe("sk-abcdefgh");
    expect(bearerKey("bearer   sk-abcdefgh ")).toBe("sk-abcdefgh");
    for (const bad of [
      "",
      "Bearer",
      "Basic abcdefgh",
      "Bearer short",
      "Bearer a b c d e f g h",
      "sk-abcdefgh",
    ]) {
      expect(() => bearerKey(bad)).toThrow(HttpError);
    }
  });

  it("ignores blank or malformed server keys", () => {
    expect(serverKey(undefined)).toBeNull();
    expect(serverKey("   ")).toBeNull();
    expect(serverKey("two words here")).toBeNull();
    expect(serverKey(" sk-abcdefgh \n")).toBe("sk-abcdefgh");
  });

  it("takes the first forwarded address", () => {
    expect(clientId(new Headers({ "x-forwarded-for": "1.2.3.4, 10.0.0.1" }))).toBe("1.2.3.4");
    expect(clientId(new Headers({ "x-real-ip": "5.6.7.8" }))).toBe("5.6.7.8");
    expect(clientId(new Headers())).toBe("unknown");
  });
});
