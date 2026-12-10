import { describe, it, expect, vi, beforeEach } from "vitest";
import twilio from "twilio";

vi.mock("@/lib/site", () => ({ SITE_URL: "https://club.example" }));
vi.mock("@/lib/club", () => ({ getDefaultClub: async () => ({ id: 1 }) }));
vi.mock("@/lib/smsSubmit", () => ({ handleInboundSongText: async () => "thanks" }));
const update = vi.fn(() => ({ set: () => ({ where: async () => [] }) }));
vi.mock("@/db/client", () => ({ getDb: () => ({ update }) }));

process.env.TWILIO_AUTH_TOKEN = "test-token";
const { POST } = await import("./route");
const URL_ = "https://club.example/api/sms/inbound";
const req = (params: Record<string, string>, sig?: string) =>
  new Request(URL_, { method: "POST", body: new URLSearchParams(params), headers: sig ? { "x-twilio-signature": sig } : {} });

beforeEach(() => update.mockClear());

describe("/api/sms/inbound signature check", () => {
  it("rejects a request with no signature", async () => {
    const r = await POST(req({ From: "+15551234567", Body: "STOP" }));
    expect(r.status).toBe(403);
    expect(update).not.toHaveBeenCalled();
  });
  it("rejects a forged signature", async () => {
    const r = await POST(req({ From: "+15551234567", Body: "STOP" }, "bogus"));
    expect(r.status).toBe(403);
  });
  it("accepts a signature made for the www address", async () => {
    const params = { From: "+15551234567", Body: "STOP" };
    const sig = twilio.getExpectedTwilioSignature("test-token", "https://www.club.example/api/sms/inbound", params);
    expect((await POST(req(params, sig))).status).toBe(200);
  });
  it("rejects a signature made for some other site", async () => {
    const params = { From: "+15551234567", Body: "STOP" };
    const sig = twilio.getExpectedTwilioSignature("test-token", "https://evil.example/api/sms/inbound", params);
    expect((await POST(req(params, sig))).status).toBe(403);
  });
  it("accepts a real Twilio signature", async () => {
    const params = { From: "+15551234567", Body: "STOP" };
    const sig = twilio.getExpectedTwilioSignature("test-token", URL_, params);
    const r = await POST(req(params, sig));
    expect(r.status).toBe(200);
    expect(update).toHaveBeenCalled();
  });
});
