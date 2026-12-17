import { Badge, Card, CollapsibleSection, Icon, Mic, Text } from "@tranquility/design-system";

export interface DictationSectionProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/**
 * Collapsible Dictation section displaying the upcoming on-device Speech-to-Text status.
 */
export function DictationSection({ open, onOpenChange }: DictationSectionProps) {
  return (
    <Card variant="shell" data-testid="dictation-section">
      <CollapsibleSection title="Dictation" icon={Mic} open={open} onOpenChange={onOpenChange}>
        <div className="pt-gutter-xs">
          <Card
            as="div"
            variant="nested"
            className="border-dashed flex flex-wrap items-center justify-between gap-gutter-sm"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <Icon icon={Mic} size="sm" className="text-on-surface-variant" />
              <Text variant="ui-md" tone="muted">
                On-device Dictation in development.
              </Text>
            </div>
            <Badge variant="status" tone="neutral">
              Coming soon
            </Badge>
          </Card>
        </div>
      </CollapsibleSection>
    </Card>
  );
}
