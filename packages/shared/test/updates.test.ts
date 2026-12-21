import { describe, expect, it } from "vitest";
import {
  DEFAULT_APP_SETTINGS,
  UpdateCheckOutcomeSchema,
  UpdateDisabledReasonSchema,
  UpdateFailureReasonSchema,
  UpdatePhaseSchema,
  UpdateReleaseMetadataSchema,
  UpdateStateSnapshotSchema,
  UpdateTriggerSchema,
} from "../src/index.js";

const RELEASE = {
  version: "0.2.0",
  tag: "v0.2.0",
  title: "Tranquility v0.2.0",
  notes: "Release notes",
  releaseUrl: "https://github.com/njitss/Tranquility/releases/tag/v0.2.0",
  publishedAt: "2026-12-20T12:00:00Z",
};

const SNAPSHOT = {
  phase: "update-available",
  currentVersion: "0.1.0",
  checkingTrigger: null,
  release: RELEASE,
  failure: null,
  disabledReason: null,
};

describe("update shared contracts", () => {
  it("validates snapshot phases, triggers, failure reasons, and disabled reasons", () => {
    expect(UpdatePhaseSchema.options).toEqual([
      "idle",
      "checking",
      "up-to-date",
      "update-available",
      "unavailable",
      "disabled",
    ]);
    expect(UpdateTriggerSchema.options).toEqual(["automatic", "manual"]);
    expect(UpdateFailureReasonSchema.options).toEqual([
      "rate-limited",
      "network",
      "timeout",
      "http-error",
      "malformed-response",
    ]);
    expect(UpdateDisabledReasonSchema.options).toEqual(["mock", "e2e", "kill-switch"]);

    expect(UpdateStateSnapshotSchema.parse(SNAPSHOT)).toEqual(SNAPSHOT);
    expect(UpdateReleaseMetadataSchema.parse(RELEASE)).toEqual(RELEASE);
    expect(
      UpdateStateSnapshotSchema.parse({
        phase: "unavailable",
        currentVersion: "0.1.0",
        checkingTrigger: "manual",
        release: null,
        failure: { reason: "rate-limited", trigger: "manual" },
        disabledReason: null,
      }),
    ).toMatchObject({ phase: "unavailable", failure: { reason: "rate-limited" } });
    expect(
      UpdateStateSnapshotSchema.parse({
        phase: "disabled",
        currentVersion: "0.1.0",
        checkingTrigger: null,
        release: null,
        failure: null,
        disabledReason: "kill-switch",
      }),
    ).toMatchObject({ phase: "disabled", disabledReason: "kill-switch" });
  });

  it("rejects invalid snapshot values and missing snapshot fields", () => {
    expect(() => UpdateStateSnapshotSchema.parse({ ...SNAPSHOT, phase: "idle-check" })).toThrow();
    expect(() =>
      UpdateStateSnapshotSchema.parse({
        ...SNAPSHOT,
        failure: { reason: "offline", trigger: "manual" },
      }),
    ).toThrow();
    expect(() =>
      UpdateStateSnapshotSchema.parse({
        ...SNAPSHOT,
        failure: { reason: "network", trigger: "scheduled" },
      }),
    ).toThrow();
    expect(() =>
      UpdateStateSnapshotSchema.parse({ ...SNAPSHOT, disabledReason: "headless" }),
    ).toThrow();
    expect(() => UpdateStateSnapshotSchema.parse({ phase: "idle" })).toThrow();
    expect(() =>
      UpdateStateSnapshotSchema.parse({
        ...SNAPSHOT,
        release: { ...RELEASE, publishedAt: null },
      }),
    ).not.toThrow();
  });

  it("validates the three update check outcome variants", () => {
    expect(
      UpdateCheckOutcomeSchema.parse({ status: "update-available", release: RELEASE }),
    ).toEqual({ status: "update-available", release: RELEASE });
    expect(UpdateCheckOutcomeSchema.parse({ status: "up-to-date" })).toEqual({
      status: "up-to-date",
    });
    expect(UpdateCheckOutcomeSchema.parse({ status: "unavailable", reason: "timeout" })).toEqual({
      status: "unavailable",
      reason: "timeout",
    });
    expect(() => UpdateCheckOutcomeSchema.parse({ status: "update-available" })).toThrow();
    expect(() =>
      UpdateCheckOutcomeSchema.parse({ status: "unavailable", reason: "teapot" }),
    ).toThrow();
    expect(() => UpdateCheckOutcomeSchema.parse({ status: "disabled" })).toThrow();
  });

  it("does not add a persisted autoCheckUpdates setting", () => {
    expect("autoCheckUpdates" in DEFAULT_APP_SETTINGS.general).toBe(false);
  });
});
