import { Text } from "@tranquility/design-system";

/**
 * Editorial Home masthead pairing the serif Tranquility title with the space prompt.
 */
export function HomeHeader() {
  return (
    <header className="flex flex-col items-center gap-gutter-xs text-center">
      <Text as="h1" id="home-title" variant="headline-lg" className="text-balance">
        Tranquility
      </Text>
      <Text as="p" variant="ui-md" tone="muted">
        Select a space to begin
      </Text>
    </header>
  );
}
