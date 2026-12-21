import type { DictationStatus, DictationSupportedLanguage } from "@tranquility/shared";

function baseLanguageName(label: string): string {
  const searchable = label.trim();
  const index = searchable.indexOf(" (");
  return index === -1 ? searchable : searchable.slice(0, index);
}

function displayLanguageName(
  code: string,
  supported: readonly DictationSupportedLanguage[],
): string {
  const match = supported.find((language) => language.id === code);
  if (match) {
    return baseLanguageName(match.label);
  }
  try {
    const names = new Intl.DisplayNames(["en"], { type: "language" });
    const resolved = names.of(code);
    if (resolved && resolved !== code) {
      return resolved;
    }
  } catch {
    // Fall back to the locale code when Intl.DisplayNames is unavailable.
  }
  return code;
}

export function languageOptionLabel(
  code: string,
  supported: readonly DictationSupportedLanguage[],
): string {
  const name = displayLanguageName(code, supported);
  return name === code ? code : `${name} (${code})`;
}

export function requestedLanguageName(dictation: DictationStatus): string {
  const code =
    dictation.requestedLanguage === "auto"
      ? (dictation.resolvedLocale ?? dictation.requestedLanguage)
      : dictation.requestedLanguage;
  const match = dictation.supportedLanguages.find((language) => language.id === code);
  if (match) {
    return match.label;
  }
  if (code === "auto") {
    return "English (United States)";
  }
  return languageOptionLabel(code, dictation.supportedLanguages);
}

export function onDeviceLanguageOptions(
  supported: readonly DictationSupportedLanguage[],
): DictationSupportedLanguage[] {
  const deduped = new Map<string, DictationSupportedLanguage>();
  for (const language of supported) {
    if (language.onDevice === true && !deduped.has(language.id)) {
      deduped.set(language.id, language);
    }
  }
  return [...deduped.values()].sort((a, b) => {
    const labelA = languageOptionLabel(a.id, supported);
    const labelB = languageOptionLabel(b.id, supported);
    return labelA.localeCompare(labelB);
  });
}

export function shortcutWarning(
  dictation: DictationStatus,
): { copy: string; error: boolean } | null {
  if (dictation.state === "checking" || dictation.shortcut.status !== "unavailable") {
    return null;
  }
  if (dictation.shortcut.unavailableReason === "input-monitoring") {
    return {
      copy: "Hold mode needs Input Monitoring. Grant Input Monitoring or switch to Toggle.",
      error: false,
    };
  }
  if (
    dictation.shortcut.unavailableReason === "conflict" ||
    dictation.shortcut.unavailableReason === "invalid-accelerator"
  ) {
    return { copy: "Alt+Space is unavailable.", error: false };
  }
  return { copy: "On-device Dictation shortcut is unavailable.", error: true };
}
