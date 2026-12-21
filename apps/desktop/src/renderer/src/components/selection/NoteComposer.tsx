import { Button, Card, Check, FilePen, Icon, Text, Textarea, X } from "@tranquility/design-system";
import type { TooltipHandlers } from "./types.js";

export interface NoteComposerProps {
  noteDraft: string;
  savingNote: boolean;
  onNoteDraftChange: (value: string) => void;
  onCancel: () => void;
  onSubmit: () => void;
  tooltipHandlers: TooltipHandlers;
}

export function NoteComposer({
  noteDraft,
  savingNote,
  onNoteDraftChange,
  onCancel,
  onSubmit,
  tooltipHandlers,
}: NoteComposerProps) {
  return (
    <Card
      as="div"
      variant="nested"
      className="p-0 bg-transparent flex flex-col gap-0 overflow-hidden"
    >
      <div className="flex items-center gap-1.5 px-3 py-2">
        <Icon icon={FilePen} size="xs" className="text-primary" />
        <Text as="span" variant="label-md" className="font-semibold">
          Note
        </Text>
      </div>
      <div className="p-2.5 bg-surface-container-low/70 border-t border-outline-variant/60 flex flex-col gap-1.5">
        <Textarea
          aria-label="Note"
          rows={2}
          value={noteDraft}
          onChange={(event) => onNoteDraftChange(event.target.value)}
          placeholder="Add a note..."
          className="border-0 bg-transparent p-0 resize-none"
        />
        <div className="flex items-center justify-end gap-1">
          <Button
            variant="utility"
            size="sm"
            className="w-7 h-7 px-0 py-0 rounded-sm"
            aria-label="Cancel note"
            {...tooltipHandlers("Cancel note")}
            onClick={onCancel}
          >
            <Icon icon={X} size="sm" />
          </Button>
          <Button
            variant="primary"
            size="sm"
            className="w-7 h-7 px-0 py-0 rounded-sm"
            aria-label="Save note"
            {...tooltipHandlers("Save note")}
            disabled={!noteDraft.trim() || savingNote}
            onClick={onSubmit}
          >
            <Icon icon={Check} size="sm" />
          </Button>
        </div>
      </div>
    </Card>
  );
}
