import { Button, Icon, Input, Play, Square } from "@tranquility/design-system";
import type { FormEvent, RefObject } from "react";
import {
  PRONUNCIATION_LEXICON_MATCHING_HELPER,
  PRONUNCIATION_LEXICON_MOCK_NOTE,
  PRONUNCIATION_LEXICON_REPLACE_GLOBAL_HINT,
} from "./pronunciationCopy.js";

export interface PronunciationEntryFormProps {
  editing: boolean;
  phraseInputId: string;
  respellingInputId: string;
  phraseErrorId: string;
  respellingErrorId: string;
  helperId: string;
  phraseInputRef: RefObject<HTMLInputElement>;
  phrase: string;
  respelling: string;
  errors: { phrase?: string; respelling?: string };
  busy: boolean;
  disabled: boolean;
  previewBusy: boolean;
  previewingDraft: boolean;
  previewError: string | null;
  saveError: string | null;
  showReplaceHint: boolean;
  showMockNote: boolean;
  onPhraseChange: (value: string) => void;
  onRespellingChange: (value: string) => void;
  onClearSaveError: () => void;
  onClearPreviewError: () => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => Promise<void> | void;
  onPreviewDraft: () => void;
  onCancel: () => void;
}

export function PronunciationEntryForm({
  editing,
  phraseInputId,
  respellingInputId,
  phraseErrorId,
  respellingErrorId,
  helperId,
  phraseInputRef,
  phrase,
  respelling,
  errors,
  busy,
  disabled,
  previewBusy,
  previewingDraft,
  previewError,
  saveError,
  showReplaceHint,
  showMockNote,
  onPhraseChange,
  onRespellingChange,
  onClearSaveError,
  onClearPreviewError,
  onSubmit,
  onPreviewDraft,
  onCancel,
}: PronunciationEntryFormProps) {
  return (
    <form
      aria-label={editing ? "Edit pronunciation entry" : "Add pronunciation entry"}
      aria-busy={busy || undefined}
      onSubmit={(event) => void onSubmit(event)}
      className="flex flex-col gap-2 rounded-default border border-outline-variant/80 bg-surface-container-low/60 p-2.5"
    >
      <div className="flex flex-col gap-1">
        <label htmlFor={phraseInputId} className="font-label text-label-md text-on-surface-variant">
          Word or phrase
        </label>
        <Input
          ref={phraseInputRef}
          id={phraseInputId}
          className="py-1.5"
          value={phrase}
          placeholder="e.g. Siobhan"
          aria-invalid={Boolean(errors.phrase) || undefined}
          aria-describedby={errors.phrase ? `${helperId} ${phraseErrorId}` : helperId}
          disabled={busy || disabled}
          onChange={(event) => {
            onClearSaveError();
            onClearPreviewError();
            onPhraseChange(event.target.value);
          }}
        />
        {errors.phrase ? (
          <p id={phraseErrorId} role="alert" className="font-ui text-ui-sm text-status-err m-0">
            {errors.phrase}
          </p>
        ) : null}
      </div>

      <div className="flex flex-col gap-1">
        <label
          htmlFor={respellingInputId}
          className="font-label text-label-md text-on-surface-variant"
        >
          Phonetic respelling
        </label>
        <Input
          id={respellingInputId}
          className="py-1.5"
          value={respelling}
          placeholder="e.g. Shiv-awn"
          aria-invalid={Boolean(errors.respelling) || undefined}
          aria-describedby={errors.respelling ? `${helperId} ${respellingErrorId}` : helperId}
          disabled={busy || disabled}
          onChange={(event) => {
            onClearSaveError();
            onClearPreviewError();
            onRespellingChange(event.target.value);
          }}
        />
        {errors.respelling ? (
          <p id={respellingErrorId} role="alert" className="font-ui text-ui-sm text-status-err m-0">
            {errors.respelling}
          </p>
        ) : null}
      </div>

      {showReplaceHint ? (
        <p className="font-ui text-ui-sm text-on-surface-variant m-0">
          {PRONUNCIATION_LEXICON_REPLACE_GLOBAL_HINT}
        </p>
      ) : null}

      <p id={helperId} className="font-ui text-ui-sm text-on-surface-variant m-0">
        {PRONUNCIATION_LEXICON_MATCHING_HELPER}
      </p>

      {saveError ? (
        <p role="alert" className="font-ui text-ui-sm text-status-err m-0">
          {saveError}
        </p>
      ) : null}

      <div className="flex flex-wrap items-center gap-1.5">
        <Button
          variant="utility"
          size="sm"
          aria-busy={previewBusy || undefined}
          disabled={disabled || busy || previewBusy}
          onClick={onPreviewDraft}
        >
          <Icon icon={previewingDraft ? Square : Play} size="xs" />
          <span>{previewingDraft ? "Stop" : "Preview"}</span>
        </Button>
        <Button
          type="submit"
          variant="secondary"
          size="sm"
          aria-busy={busy || undefined}
          disabled={disabled || busy}
        >
          {busy ? "Saving…" : "Save"}
        </Button>
        <Button variant="utility" size="sm" disabled={disabled || busy} onClick={onCancel}>
          Cancel
        </Button>
      </div>

      {showMockNote ? (
        <p data-testid="mock-tts-note" className="font-ui text-ui-sm text-on-surface-variant m-0">
          {PRONUNCIATION_LEXICON_MOCK_NOTE}
        </p>
      ) : null}
      {previewError ? (
        <p role="alert" className="font-ui text-ui-sm text-status-err m-0">
          {previewError}
        </p>
      ) : null}
    </form>
  );
}
