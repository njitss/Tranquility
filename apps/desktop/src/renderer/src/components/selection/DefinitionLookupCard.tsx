import { BookOpen, Card, Icon, Text } from "@tranquility/design-system";
import type { DefinitionLookupState } from "./types.js";

export interface DefinitionLookupCardProps {
  definitionLookup: DefinitionLookupState;
}

export function DefinitionLookupCard({ definitionLookup }: DefinitionLookupCardProps) {
  return (
    <div aria-live="polite">
      {definitionLookup.status === "loading" ? (
        <Text as="output" variant="label-md" tone="muted">
          Looking up definition…
        </Text>
      ) : null}
      {definitionLookup.status === "found" ? (
        <Card
          as="div"
          variant="nested"
          className="p-0 bg-transparent flex flex-col gap-0 overflow-hidden"
        >
          <div className="flex items-center gap-1.5 px-3 py-2">
            <Icon icon={BookOpen} size="xs" className="text-primary" />
            <Text as="span" variant="label-md" className="font-semibold">
              {definitionLookup.term}
            </Text>
          </div>
          <div className="p-2.5 bg-surface-container-low/70 border-t border-outline-variant/60">
            <Text as="p" variant="ui-md">
              {definitionLookup.definition}
            </Text>
          </div>
        </Card>
      ) : null}
      {definitionLookup.status === "not-found" ? (
        <Text as="output" variant="label-md" tone="muted">
          No definition found for “{definitionLookup.term}”.
        </Text>
      ) : null}
      {definitionLookup.status === "error" ? (
        <Text as="output" variant="label-md" tone="error">
          Unable to look up definition.
        </Text>
      ) : null}
    </div>
  );
}
