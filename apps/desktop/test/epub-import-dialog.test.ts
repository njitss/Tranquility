import { describe, expect, it, vi } from "vitest";
import {
  type EpubOpenDialogOptions,
  type EpubOpenDialogResult,
  createNativeEpubPicker,
} from "../src/main/core/epub-import-dialog.js";

const expectedOptions: EpubOpenDialogOptions = {
  title: "Import EPUB",
  filters: [{ name: "EPUB Books", extensions: ["epub"] }],
  properties:
    process.platform === "darwin"
      ? ["openFile", "openDirectory", "multiSelections"]
      : ["openFile", "multiSelections"],
};

describe("createNativeEpubPicker", () => {
  it("opens the parented multi-select EPUB dialog and returns selected paths in order", async () => {
    const parent = { id: "settings-window" };
    const showOpenDialog = vi.fn(
      async (_options: EpubOpenDialogOptions, _parent?: object): Promise<EpubOpenDialogResult> => ({
        canceled: false,
        filePaths: ["/tmp/a.epub", "/tmp/b.epub"],
      }),
    );
    const picker = createNativeEpubPicker(showOpenDialog, () => parent);

    await expect(picker()).resolves.toEqual(["/tmp/a.epub", "/tmp/b.epub"]);
    expect(showOpenDialog).toHaveBeenCalledTimes(1);
    expect(showOpenDialog).toHaveBeenCalledWith(expectedOptions, parent);
  });

  it("supports single selection and cancel/no selection without a parent window", async () => {
    const showOpenDialog = vi.fn(
      async (_options: EpubOpenDialogOptions): Promise<EpubOpenDialogResult> => ({
        canceled: false,
        filePaths: ["/tmp/one.epub"],
      }),
    );
    const picker = createNativeEpubPicker(showOpenDialog);

    await expect(picker()).resolves.toEqual(["/tmp/one.epub"]);
    expect(showOpenDialog).toHaveBeenCalledWith(expectedOptions);

    showOpenDialog.mockResolvedValueOnce({ canceled: true, filePaths: [] });
    await expect(picker()).resolves.toBeNull();

    showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths: [] });
    await expect(picker()).resolves.toBeNull();
  });
});
