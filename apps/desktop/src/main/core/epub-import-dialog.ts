export interface EpubOpenDialogOptions {
  title: string;
  filters: Array<{ name: string; extensions: string[] }>;
  properties: Array<"openFile" | "multiSelections">;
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
 * files is supported, while cancelling or selecting nothing returns null.
 */
export function createNativeEpubPicker(
  showOpenDialog: ShowEpubOpenDialog,
  getParent?: () => object | null,
): () => Promise<string[] | null> {
  return async () => {
    const options: EpubOpenDialogOptions = {
      title: "Import EPUB",
      filters: [{ name: "EPUB Books", extensions: ["epub"] }],
      properties: ["openFile", "multiSelections"],
    };
    const parent = getParent?.() ?? null;
    const result = parent ? await showOpenDialog(options, parent) : await showOpenDialog(options);
    if (result.canceled || result.filePaths.length === 0) {
      return null;
    }
    return [...result.filePaths];
  };
}
