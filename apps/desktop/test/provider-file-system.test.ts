import { describe, expect, it } from "vitest";
import { ProviderFsError, getProviderErrorCode } from "../src/main/core/provider-file-system.js";

describe("provider filesystem errors", () => {
  it("normalizes string and numeric error codes while falling back to EUNKNOWN", () => {
    expect(getProviderErrorCode({ code: "ENOENT" })).toBe("ENOENT");
    expect(getProviderErrorCode({ code: 13 })).toBe("13");
    expect(getProviderErrorCode({ code: "" })).toBe("EUNKNOWN");
    expect(getProviderErrorCode({ code: null })).toBe("EUNKNOWN");
    expect(getProviderErrorCode(null)).toBe("EUNKNOWN");
    expect(getProviderErrorCode("raw-error")).toBe("EUNKNOWN");
  });

  it("preserves ProviderFsError code, name, message, and cause", () => {
    const cause = new Error("root cause");
    const error = new ProviderFsError("EACCES", "Access denied", { cause });
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe("ProviderFsError");
    expect(error.code).toBe("EACCES");
    expect(error.message).toBe("Access denied");
    expect(error.cause).toBe(cause);
  });
});
