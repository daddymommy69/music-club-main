import { describe, it, expect, vi, beforeEach } from "vitest";

/**
 * Login-code limits (2026-12-10 security pass). The DB is faked: each
 * awaited select chain takes the next answer from `answers`, and
 * inserts/updates are recorded in `writes`.
 */
let answers: unknown[][] = [];
let writes: string[] = [];

function chain(kind: string): unknown {
  const c: Record<string, unknown> = {};
  for (const m of ["from", "where", "orderBy", "limit", "values", "set", "returning"]) c[m] = () => c;
  c.then = (ok: (v: unknown) => unknown) => {
    if (kind === "select") return Promise.resolve(answers.shift() ?? []).then(ok);
    writes.push(kind);
    return Promise.resolve([]).then(ok);
  };
  return c;
}

vi.mock("@/db/client", () => ({
  getDb: () => ({ select: () => chain("select"), insert: () => chain("insert"), update: () => chain("update") }),
}));
vi.mock("./email", () => ({ sendEmail: vi.fn(async () => {}) }));

const { issueLoginCode, verifyLoginCode } = await import("./members");
const member = { id: 7, email: "a@example.com" } as Parameters<typeof issueLoginCode>[0];
const live = (failedAttempts: number) => ({ id: 1, memberId: 7, code: "123456", failedAttempts, consumedAt: null, expiresAt: new Date(Date.now() + 60_000) });

beforeEach(() => {
  answers = [];
  writes = [];
});

describe("issueLoginCode", () => {
  it("sends a code when under the limit", async () => {
    answers = [[{ n: 4 }]];
    expect(await issueLoginCode(member)).toBe(true);
    expect(writes).toEqual(["insert"]);
  });
  it("refuses a 6th code within 15 minutes", async () => {
    answers = [[{ n: 5 }]];
    expect(await issueLoginCode(member)).toBe(false);
    expect(writes).toEqual([]);
  });
});

describe("verifyLoginCode lockout", () => {
  it("locks when wrong tries add up across several live codes", async () => {
    answers = [[live(3), live(3), live(2)]];
    expect(await verifyLoginCode(7, "000000")).toEqual({ ok: false, reason: "locked" });
  });
  it("still accepts a right code under the limit", async () => {
    answers = [[live(3), live(4)], [live(0)]];
    expect(await verifyLoginCode(7, "123456")).toEqual({ ok: true });
    expect(writes).toEqual(["update"]);
  });
});
