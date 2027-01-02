import { describe, expect, it } from "vitest";
import { estimateValue } from "./routes/backup";
import { serializeTodos, type Db } from "./serializers";
import { todoInputSchema } from "./validation";

const base = { title: "예상 시간", date: "2027-01-02" };

describe("Todo estimate", () => {
  it("distinguishes an omitted estimate from a cleared one", () => {
    expect(todoInputSchema.parse(base)).not.toHaveProperty("estimateMinutes");
    expect(todoInputSchema.parse({ ...base, estimateMinutes: null }).estimateMinutes).toBeNull();
    expect(todoInputSchema.parse({ ...base, estimateMinutes: 30 }).estimateMinutes).toBe(30);
  });
  it("rejects values outside one day", () => {
    for (const estimateMinutes of [0, -1, 1.5, 1441, "30"]) expect(todoInputSchema.safeParse({ ...base, estimateMinutes }).success).toBe(false);
  });
  it("returns the stored value to the app and to backups", async () => {
    const row = { id: "t", categoryId: null, estimateMinutes: 25 } as unknown as Parameters<typeof serializeTodos>[1][number];
    expect((await serializeTodos({} as Db, [row]))[0].estimateMinutes).toBe(25);
    expect((await serializeTodos({} as Db, [{ ...row, estimateMinutes: null }]))[0].estimateMinutes).toBeUndefined();
  });
  it("restores only values the editor can save again", () => {
    expect([30, "45", 2000, 0, -3, undefined, null, "abc"].map(estimateValue)).toEqual([30, 45, 1440, null, null, null, null, null]);
  });
});
