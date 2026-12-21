export interface EpubOpenDialogOptions {
  title: string;
  filters: Array<{ name: string; extensions: string[] }>;
  properties: Array<"openFile" | "openDirectory" | "multiSelections">;
}

export interface EpubOpenDialogResult {
  canceled: boolean;
  filePaths: string[];
}

export type ShowEpubOpenDialog = (
  options: EpubOpenDialogOptions,
  parent?: object,
) => Promise<EpubOpenDialogResult>;

/**
 * Builds the main-process EPUB file picker used by Library import. Selecting multiple
 * files is supported, as are unpacked Apple Books `.epub` package directories on macOS,
 * while cancelling or selecting nothing returns null.
 */
export function createNativeEpubPicker(
  showOpenDialog: ShowEpubOpenDialog,
  getParent?: () => object | null,
): () => Promise<string[] | null> {
  return async () => {
    const options: EpubOpenDialogOptions = {
      title: "Import EPUB",
      filters: [{ name: "EPUB Books", extensions: ["epub"] }],
      // macOS supports selecting files and directories together; other platforms cannot combine them.
      properties:
        process.platform === "darwin"
          ? ["openFile", "openDirectory", "multiSelections"]
          : ["openFile", "multiSelections"],
    };
    const parent = getParent?.() ?? null;
    const result = parent ? await showOpenDialog(options, parent) : await showOpenDialog(options);
    if (result.canceled || result.filePaths.length === 0) {
      return null;
    }
    return [...result.filePaths];
  };
}
